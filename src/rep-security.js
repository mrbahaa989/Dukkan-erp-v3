// Field Rep APK Security, Device Binding, Attendance/Shifts, Live GPS Tracking,
// Mock Location Detection & Blocking, SOS Emergency, Risk Scoring, and App Release metadata.
import crypto from 'node:crypto';
import { recordAudit } from './audit-shifts.js';
import { verifyPasswordAsync } from './auth.js';
import { round2 as r2 } from './money.js';
import {
  MAX_REALISTIC_SPEED_KMH,
  FAR_FROM_CUSTOMER_METERS,
  ensureRepSecurityState,
  pushAlert,
  normalizeGeo,
  haversineMeters,
  pushRiskEvent,
  getActiveRepShift,
  startRepShift,
  endRepShift,
  recordRepLocationPing,
  triggerRepSos,
  computeRepRiskReport,
  getRepAppRelease,
} from './rep-security-risk.js';

export {
  MAX_REALISTIC_SPEED_KMH,
  FAR_FROM_CUSTOMER_METERS,
  ensureRepSecurityState,
  normalizeGeo,
  haversineMeters,
  pushRiskEvent,
  getActiveRepShift,
  startRepShift,
  endRepShift,
  recordRepLocationPing,
  triggerRepSos,
  computeRepRiskReport,
  getRepAppRelease,
};

const clean = (v, max = 160) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const hashSecret = (token) =>
  crypto
    .createHash('sha256')
    .update(String(token || ''))
    .digest('hex');
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export const REP_PAIRING_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const REP_MAX_PAIRING_ATTEMPTS = 5;

// ---------- QR Pairing & Single-Device Binding ----------

/** @param {any} data @param {any} opts */
export function createRepPairingCode(data, { repId, label = '', createdBy = 'owner', baseUrl = '', now = Date.now() }) {
  ensureRepSecurityState(data);
  const rep = (data.repProfiles || []).find((r) => r.id === repId && r.active !== false);
  if (!rep) throw fail(404, 'المندوبة غير موجودة أو موقوفة');

  data.repPairingCodes = data.repPairingCodes.filter((c) => c && c.expiresAt > now - 864e5);
  // Invalidate any previous unused codes for this rep so only the latest QR works
  for (const prev of data.repPairingCodes) {
    if (prev.repId === rep.id && !prev.usedAt) prev.usedAt = now;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const rec = {
    id: `rpair-${crypto.randomUUID()}`,
    repId: rep.id,
    repName: rep.name,
    codeHash: hashSecret(code),
    label: clean(label || `موبايل ${rep.name}`, 80),
    createdBy: clean(createdBy, 60),
    createdAt: now,
    expiresAt: now + REP_PAIRING_TTL_MS,
    usedAt: null,
    attempts: 0,
    deviceId: null,
  };
  data.repPairingCodes.unshift(rec);
  if (data.repPairingCodes.length > 100) data.repPairingCodes.length = 100;

  const cleanBase = clean(baseUrl, 240).replace(/\/+$/, '');
  const qrPayload = JSON.stringify({
    t: 'dukkan-rep-pair',
    c: code,
    r: rep.code,
    ...(cleanBase ? { u: cleanBase } : {}),
  });

  recordAudit(data, {
    action: 'rep.pair.create',
    entity: 'rep',
    entityId: rep.id,
    actor: createdBy,
    after: { label: rec.label },
  });
  return {
    id: rec.id,
    code,
    repId: rep.id,
    repCode: rep.code,
    repName: rep.name,
    label: rec.label,
    qrPayload,
    expiresAt: new Date(rec.expiresAt).toISOString(),
  };
}

/** @param {any} data @param {any} opts */
export async function claimRepPairing(
  data,
  { code, pin, deviceLabel = '', deviceInfo = null, appVersion = '', now = Date.now() }
) {
  ensureRepSecurityState(data);
  const rawCode = String(code || '').replace(/\D/g, '');
  const rawPin = String(pin || '').trim();
  if (rawCode.length !== 6) throw fail(400, 'أدخل كود الربط المكوّن من 6 أرقام');
  if (rawPin.length < 4) throw fail(400, 'أدخل الرقم السري (PIN) للمندوبة');

  const codeHash = hashSecret(rawCode);
  const candidates = data.repPairingCodes.filter((c) => c && !c.usedAt && c.expiresAt > now);
  const match = candidates.find((c) => {
    const a = Buffer.from(c.codeHash, 'hex');
    const b = Buffer.from(codeHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
  if (!match) {
    for (const c of candidates) {
      c.attempts = (c.attempts || 0) + 1;
      if (c.attempts >= REP_MAX_PAIRING_ATTEMPTS) c.usedAt = now;
    }
    throw fail(401, 'كود الربط غير صحيح أو منتهي الصلاحية');
  }

  const rep = (data.repProfiles || []).find((r) => r.id === match.repId && r.active !== false);
  if (!rep) throw fail(403, 'حساب المندوبة غير موجود أو موقوف');

  // Verify the linked user account exists, is active, and is a rep account (refuse non-rep accounts!)
  const user = (data.users || []).find((u) => u.id === rep.userId && u.active !== false);
  if (!user) throw fail(403, 'لا يوجد حساب دخول نشط مرتبط بهذه المندوبة');
  const isRepRole = user.role === 'sales_rep' || (Array.isArray(user.perms) && user.perms.includes('rep_sell'));
  if (!isRepRole) throw fail(403, 'هذا التطبيق مخصص لحسابات المندوبات فقط');

  // Count the attempt before the slow hash check so parallel guesses cannot pass the limit.
  if ((match.attempts || 0) >= REP_MAX_PAIRING_ATTEMPTS) {
    match.usedAt = now;
    throw fail(401, 'كود الربط غير صحيح أو منتهي الصلاحية');
  }
  match.attempts = (match.attempts || 0) + 1;
  const pinOk = await verifyPasswordAsync(rawPin, user.pin || user.password || user.pinHash || user.pass || '');
  if (match.usedAt) throw fail(401, 'كود الربط غير صحيح أو منتهي الصلاحية');
  if (!pinOk) {
    if (match.attempts >= REP_MAX_PAIRING_ATTEMPTS) match.usedAt = now;
    throw fail(401, 'الرقم السري غير صحيح');
  }

  // Revoke any previous device bound to this rep (strict 1-phone-per-rep lock!)
  for (const d of data.syncDevices) {
    if (d && d.repId === rep.id && !d.revoked) {
      d.revoked = true;
      d.revokedAt = new Date(now).toISOString();
      d.revokedBy = 're_pair';
    }
  }

  const deviceId = `repdev-${crypto.randomBytes(6).toString('hex')}`;
  const rawToken = `dkrep_${crypto.randomBytes(28).toString('base64url')}`;
  const nowIso = new Date(now).toISOString();
  const safeDeviceInfo =
    deviceInfo && typeof deviceInfo === 'object'
      ? {
          model: clean(deviceInfo.model, 80),
          platform: clean(deviceInfo.platform || 'android', 30),
          osVersion: clean(deviceInfo.osVersion, 30),
          appVersion: clean(appVersion || deviceInfo.appVersion, 30),
        }
      : { platform: 'android', appVersion: clean(appVersion, 30) };

  data.syncDevices.push({
    id: deviceId,
    label: clean(deviceLabel || match.label || `موبايل ${rep.name}`, 80),
    role: 'sales_rep',
    perms: ['rep_sell'],
    warehouseId: rep.vanWarehouseId,
    repId: rep.id,
    userId: user.id,
    deviceInfo: safeDeviceInfo,
    tokenHash: hashSecret(rawToken),
    revoked: false,
    createdBy: match.createdBy || 'owner',
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastCursor: data.syncCursor || 0,
  });

  match.usedAt = now;
  match.deviceId = deviceId;
  rep.boundDeviceId = deviceId;
  rep.boundDeviceLabel = clean(deviceLabel || match.label || `موبايل ${rep.name}`, 80);
  rep.boundDeviceInfo = safeDeviceInfo;
  rep.boundAt = nowIso;

  recordAudit(data, {
    action: 'rep.device.bind',
    entity: 'rep',
    entityId: rep.id,
    actor: rep.name,
    after: { deviceId, label: rep.boundDeviceLabel, appVersion: safeDeviceInfo.appVersion },
  });
  pushAlert(data, {
    repId: rep.id,
    repName: rep.name,
    kind: 'device_bound',
    severity: 'info',
    message: `تم ربط موبايل جديد للمندوبة ${rep.name} (${rep.boundDeviceLabel})`,
    refId: deviceId,
  });

  return {
    ok: true,
    deviceId,
    deviceToken: rawToken,
    rep: {
      id: rep.id,
      code: rep.code,
      name: rep.name,
      userName: rep.userName,
      dailyTarget: r2(rep.dailyTarget || 0),
      commissionRate: r2(rep.commissionRate || 0),
    },
  };
}

/** Proves to a paired phone that this server holds its pairing, without the phone sending its token. */
export function repServerProof(data, deviceId, nonce) {
  if (!/^[a-f0-9]{32}$/.test(String(nonce || ''))) return null;
  const dev = (data.syncDevices || []).find((d) => d && d.id === deviceId && d.repId && d.tokenHash);
  return dev ? crypto.createHmac('sha256', dev.tokenHash).update(nonce).digest('hex') : null;
}

/** @param {any} data @param {string} token */
export function verifyRepDeviceToken(data, token) {
  ensureRepSecurityState(data);
  const raw = String(token || '').trim();
  if (!raw || raw.length < 16 || !raw.startsWith('dkrep_')) return null;
  const h = hashSecret(raw);
  const dev = data.syncDevices.find((d) => {
    if (!d || d.revoked || !d.tokenHash || !d.repId) return false;
    const a = Buffer.from(d.tokenHash, 'hex');
    const b = Buffer.from(h, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
  if (!dev) return null;
  const rep = (data.repProfiles || []).find((r) => r.id === dev.repId && r.active !== false);
  if (!rep || rep.boundDeviceId !== dev.id) return null;
  dev.lastSeenAt = new Date().toISOString();
  return { device: dev, rep };
}

/** @param {any} data @param {string} repId @param {string} actor @param {Function|null} revokeUserSessionsFn */
export function revokeRepDevice(data, repId, actor = 'owner', revokeUserSessionsFn = null) {
  ensureRepSecurityState(data);
  const rep = (data.repProfiles || []).find((r) => r.id === repId);
  if (!rep) throw fail(404, 'المندوبة غير موجودة');
  const nowIso = new Date().toISOString();
  let revokedCount = 0;
  for (const d of data.syncDevices) {
    if (d && (d.repId === rep.id || d.id === rep.boundDeviceId) && !d.revoked) {
      d.revoked = true;
      d.revokedAt = nowIso;
      d.revokedBy = actor;
      revokedCount += 1;
    }
  }
  rep.boundDeviceId = null;
  rep.boundDeviceLabel = '';
  rep.boundAt = null;
  if (rep.userId && typeof revokeUserSessionsFn === 'function') {
    try {
      revokeUserSessionsFn(data, rep.userId);
    } catch {
      /* ignore */
    }
  }
  // End active shift if phone was revoked/lost
  const activeShift = getActiveRepShift(data, rep.id);
  if (activeShift) {
    activeShift.status = 'ended';
    activeShift.endedAt = nowIso;
    activeShift.endedReason = 'device_revoked';
  }
  recordAudit(data, { action: 'rep.device.revoke', entity: 'rep', entityId: rep.id, actor, after: { revokedCount } });
  pushAlert(data, {
    repId: rep.id,
    repName: rep.name,
    kind: 'device_revoked',
    severity: 'warn',
    message: `تم إلغاء ربط موبايل المندوبة ${rep.name} وإيقاف دخوله فورًا`,
    refId: rep.id,
  });
  return { ok: true, revokedCount };
}

/** @param {any} data @param {any} req @param {any} rep */
export function assertRepDeviceAllowed(data, req, rep) {
  if (req.isOwner) return true;
  const requireBound = Boolean(data.repSettings?.requireBoundDevice);
  const hasBound = Boolean(rep.boundDeviceId);
  if (!hasBound && !requireBound) return true;
  if (req.repDevice && req.repDevice.id === rep.boundDeviceId && !req.repDevice.revoked) return true;
  if (req.syncDevice && req.syncDevice.id === rep.boundDeviceId && !req.syncDevice.revoked) return true;
  pushRiskEvent(data, {
    repId: rep.id,
    repName: rep.name,
    kind: 'device_mismatch',
    weight: 25,
    message: `محاولة دخول أو عملية من جهاز غير مربوط بحساب ${rep.name}`,
  });
  pushAlert(data, {
    repId: rep.id,
    repName: rep.name,
    kind: 'device_mismatch',
    severity: 'bad',
    message: `محاولة استخدام حساب ${rep.name} من جهاز غير معتمد!`,
    refId: rep.id,
  });
  throw fail(
    403,
    hasBound
      ? 'هذا الحساب مربوط بموبايل آخر فقط. استخدم الجهاز المعتمد أو اطلب إعادة الربط من صاحب المحل.'
      : 'يجب ربط موبايل المندوبة عبر كود QR من صاحب المحل أولًا.',
    { code: 'device_mismatch' }
  );
}
