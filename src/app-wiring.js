// Shared wiring helpers for src/app.js: rate limiters, session lifecycle,
// automatic snapshots, /api/* authentication/RBAC guard, and /api/basics payload.
import fs from 'node:fs';
import path from 'node:path';
import { createServerSession, verifyServerSession, parseCookies, RateLimiter, BackoffLimiter } from './auth.js';
import { send, cookie, VERSION } from './http.js';
import { resolve as resolvePerms, PERMS, ROLES, LEGACY_STAFF } from './permissions.js';
import { verifySyncDeviceToken } from './sync-protocol.js';
import { verifyRepDeviceToken } from './rep-security.js';
import { getRepByActor } from './field-reps.js';
import { getRatingStats } from './commerce.js';
import { isGeminiConfigured } from './gemini.js';
import { DEFAULT_RECEIPT_TEMPLATE } from './growth-suite.js';
import { writeSnapshot, listSnapshots } from './backups-helper.js';
import { getCountryProfile } from './country-compliance.js';

export function createAppLimiters() {
  return {
    setupLimiter: new BackoffLimiter({
      freeAttempts: 5,
      baseDelayMs: 30_000,
      maxDelayMs: 15 * 60_000,
      resetAfterMs: 30 * 60_000,
    }),
    userLoginLimiter: new BackoffLimiter({
      freeAttempts: 10,
      baseDelayMs: 30_000,
      maxDelayMs: 15 * 60_000,
      resetAfterMs: 24 * 60 * 60_000,
    }),
    pairingLimiter: new BackoffLimiter({
      freeAttempts: 5,
      baseDelayMs: 60_000,
      maxDelayMs: 30 * 60_000,
      resetAfterMs: 30 * 60_000,
    }),
    ipUserLoginLimiter: new BackoffLimiter({
      freeAttempts: 10,
      baseDelayMs: 30_000,
      maxDelayMs: 15 * 60_000,
      resetAfterMs: 24 * 60 * 60_000,
    }),
    loginInFlight: new Map(),
    hookLimiter: new RateLimiter(30, 15 * 60_000),
    pairingGlobal: new RateLimiter(30, 10 * 60_000),
  };
}

export function createSessionManager({ data, env, save, flush }) {
  const userById = (id) => data.users.find((u) => u.id === id && u.active !== false);
  const actorInfo = (uid) => {
    if (uid === 'owner') return { name: 'owner', label: 'المالك', perms: Object.keys(PERMS) };
    if (uid === 'staff') return { name: 'staff', label: LEGACY_STAFF.label, perms: LEGACY_STAFF.perms };
    const u = userById(uid);
    return u
      ? { name: u.name, label: ROLES[u.role]?.label || 'موظف', perms: u.perms || [], warehouseId: u.warehouseId || '' }
      : null;
  };
  const isSessionUserValid = (uid, rec) => {
    if (uid === 'owner') return Boolean(data.admin);
    if (uid === 'staff') return Boolean(data.meta.staffPinHash);
    const u = userById(uid);
    if (!u) return false;
    return !rec.role || rec.role === u.role;
  };
  const currentSession = (req) => {
    const token = parseCookies(req.headers.cookie).dukkan_session;
    const hit = verifyServerSession(data.sessions, token, { isValid: isSessionUserValid });
    if (hit && Date.now() - (Number(hit.session.lastSeenAt) || 0) > 5 * 60_000) {
      hit.session.lastSeenAt = Date.now();
      save({ catalog: false });
    }
    return hit;
  };
  const whoIs = (req) => currentSession(req)?.uid || null;
  /** @param {string} uid @param {any} [req] */
  const issueSession = (uid, req = null) =>
    createServerSession(data.sessions, uid, {
      ttlDays: uid === 'owner' ? 30 : 14,
      role: uid === 'owner' ? 'owner' : uid === 'staff' ? 'staff' : userById(uid)?.role || 'cashier',
      ua: req?.headers?.['user-agent'] || '',
    });
  const newSession = (req, uid) => {
    const token = issueSession(uid, req);
    flush();
    return cookie(req, 'dukkan_session', token, uid === 'owner' ? 30 * 86400 : 14 * 86400, '/', env);
  };
  return { actorInfo, currentSession, whoIs, issueSession, newSession };
}

export function createBackupScheduler({ data, dataDir }) {
  const backupDirPath = () => path.join(dataDir, 'backups');
  const listBackups = () => listSnapshots(backupDirPath());
  const writeBackup = (kind) => writeSnapshot(backupDirPath(), data, kind);

  const autoBackup = () => {
    try {
      if (data.admin) {
        const last = fs.existsSync(backupDirPath())
          ? fs
              .readdirSync(backupDirPath())
              .filter((f) => f.startsWith('auto-'))
              .sort()
              .pop()
          : null;
        if (!last || Date.now() - fs.statSync(path.join(backupDirPath(), last)).mtimeMs > 864e5) {
          writeBackup('auto');
        }
      }
    } catch (e) {
      console.error('auto backup failed', e.message);
    }
  };
  const autoBackupBoot = setTimeout(autoBackup, 3000);
  autoBackupBoot.unref();
  const autoBackupTimer = setInterval(autoBackup, 6 * 3600e3);
  autoBackupTimer.unref();

  return { backupDirPath, listBackups, writeBackup, autoBackupBoot, autoBackupTimer };
}

export function authenticateApiRequest({ req, res, p, method, data, whoIs, actorInfo }) {
  /** @type {string | null} */
  let who = null;
  const devToken = req.headers['x-sync-device-token'];
  const repDevToken = req.headers['x-rep-device-token'];
  if (
    repDevToken &&
    (p.startsWith('/api/rep/') || p === '/api/basics' || /^\/api\/sync\/(push|pull|status|queue)$/.test(p))
  ) {
    const found = verifyRepDeviceToken(data, String(repDevToken));
    if (!found) {
      send(res, 401, { error: 'تم إلغاء ربط هذا الجهاز أو رمز الجهاز غير صالح.', code: 'device_revoked' });
      return null;
    }
    req.actor = found.rep.name;
    req.userId = found.rep.userId || '';
    req.perms = ['rep_sell'];
    req.isOwner = false;
    req.repDevice = found.device;
    req.repId = found.rep.id;
    req.syncDevice = found.device;
    who = 'staff';
  } else if (devToken && /^\/api\/sync\/(push|pull|status|queue)$/.test(p)) {
    const dev = verifySyncDeviceToken(data, devToken);
    if (!dev) {
      send(res, 401, { error: 'رمز جهاز المزامنة غير صالح أو ملغى.' });
      return null;
    }
    req.actor = dev.label || dev.id;
    req.perms = Array.isArray(dev.perms) ? dev.perms : ['sell'];
    req.isOwner = false;
    req.syncDevice = dev;
    req.warehouseScope = dev.warehouseId || '';
    who = 'staff';
  } else {
    const uid = whoIs(req);
    if (!uid) {
      send(res, 401, { error: 'Not signed in' });
      return null;
    }
    const info = actorInfo(uid);
    req.userId = uid;
    req.actor = info.name;
    req.perms = info.perms;
    req.isOwner = uid === 'owner';
    req.warehouseScope = uid === 'owner' ? '' : info.warehouseId || '';
    const rv = resolvePerms(info.perms, uid === 'owner', method, p);
    if (rv.denied) {
      send(res, 403, { error: 'مش مسموح لك بالعملية دي. اطلب الصلاحية من المالك.' });
      return null;
    }
    who = rv.who;
  }

  const isRepOnly =
    !req.isOwner &&
    Array.isArray(req.perms) &&
    req.perms.includes('rep_sell') &&
    !req.perms.includes('reps') &&
    !req.perms.includes('accounting');
  if (isRepOnly && method !== 'GET') {
    if (
      /^\/api\/(sales|quote|orders|parties\/[^/]+\/payments|books\/parties\/[^/]+\/payment|stock\/|warehouses|transfers)/.test(
        p
      )
    ) {
      send(res, 403, {
        error: 'حساب المندوبة مخصص للبيع والتحصيل من داخل تطبيق المندوبات فقط.',
        code: 'rep_channel_locked',
      });
      return null;
    }
  }
  return who;
}

export function buildBasicsPayload({ data, req, env, loyalty }) {
  const s = data.settings;
  return {
    loyalty: loyalty(),
    role: req.actor === 'owner' ? 'owner' : 'staff',
    perms: req.perms,
    me: req.actor,
    businessName: s.businessName,
    businessType: s.businessType || 'general',
    businessSize: s.businessSize || 'single_large',
    salesModes: s.salesModes || ['piece', 'weight', 'wholesale'],
    phone: s.phone,
    address: s.address,
    taxId: s.taxId || '',
    country: getCountryProfile(s.country, env).code,
    dialCode: getCountryProfile(s.country, env).dialCode,
    taxSystem: getCountryProfile(s.country, env).taxSystem,
    currencyLabelAr: getCountryProfile(s.country, env).currencyLabelAr,
    timezone: s.timezone || getCountryProfile(s.country, env).timeZone,
    currency: s.currency,
    deliveryFee: s.deliveryFee || 0,
    categories: s.categories,
    units: s.units,
    footer: s.footer,
    taxRate: s.taxRate,
    taxIncluded: s.taxIncluded,
    allowNegative: s.allowNegative,
    brandLogo: s.brandLogo || '',
    brandColor: /^#[0-9a-fA-F]{6}$/.test(s.brandColor || '') ? s.brandColor : '#059669',
    receiptTemplate: { ...DEFAULT_RECEIPT_TEMPLATE, ...(s.receiptTemplate || {}) },
    repProfileId: getRepByActor(data, { userId: req.userId || '', actorName: req.actor || '' })?.id || null,
    lang: s.lang,
    geminiReady: isGeminiConfigured(env),
    ratings: getRatingStats(data),
    version: VERSION,
    saasAdminAvailable:
      req.actor === 'owner' && Boolean(env.SAAS_MODE === 'true' || String(env.SAAS_ADMIN_KEY || '').trim()),
  };
}
