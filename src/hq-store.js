// Dukkan HQ Fleet Command SQLite WAL database store.
// Schema, prepared statements, and crypto helpers live in hq-store-schema.js.
// Broadcasts, audit log listing, and license registry live in hq-store-licenses.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  OFFLINE_AFTER_MS,
  STALE_AFTER_MS,
  GRACE_DAYS_DEFAULT,
  ALLOWED_PLANS,
  ALLOWED_STATUS,
  ALLOWED_CMD_TYPES,
  hashInstanceToken,
  hashInstanceTokenAsync,
  verifyInstanceTokenHash,
  verifyInstanceTokenHashAsync,
  tokenFingerprint,
  cleanStr,
  safeNum,
  safeInt,
  mapInstanceRow,
  initHqSchemaAndStatements,
} from './hq-store-schema.js';
import { createHqLicensesAndBroadcasts } from './hq-store-licenses.js';

export {
  OFFLINE_AFTER_MS,
  STALE_AFTER_MS,
  GRACE_DAYS_DEFAULT,
  hashInstanceToken,
  hashInstanceTokenAsync,
  verifyInstanceTokenHash,
  verifyInstanceTokenHashAsync,
};

/** @type {any} */
let DatabaseSync = null;
{
  const original = process.emitWarning;
  process.emitWarning = function patched(warning, ...rest) {
    const text = typeof warning === 'string' ? warning : warning?.message;
    if (text && /SQLite is an experimental/i.test(text)) return;
    return original.call(this, warning, ...rest);
  };
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    DatabaseSync = null;
  } finally {
    process.emitWarning = original;
  }
}

export function createHqStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'hq.db');
  if (!DatabaseSync) {
    throw new Error('node:sqlite is required for Dukkan HQ fleet database (Node 22.5+).');
  }

  const db = new DatabaseSync(dbPath);
  const stmt = initHqSchemaAndStatements(db);

  function audit(actor, action, targetId = '', detail = {}) {
    stmt.insertAudit.run(
      cleanStr(actor, 60) || 'hq-admin',
      cleanStr(action, 80),
      cleanStr(targetId, 80),
      JSON.stringify(detail || {}),
      new Date().toISOString()
    );
  }

  const { createBroadcast, listBroadcasts, deleteBroadcast, listAudit, recordLicense, listLicenses, revokeLicense } =
    createHqLicensesAndBroadcasts({ stmt, audit, cleanStr, safeInt, ALLOWED_PLANS });

  function generateRawToken() {
    return `dkhq_${crypto.randomBytes(24).toString('base64url')}`;
  }

  function normalizeStoreCode(raw) {
    const s = cleanStr(raw, 40)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return s || `SHOP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  function createInstance(input = {}, actor = 'hq-admin') {
    const businessName = cleanStr(input.businessName, 100);
    if (!businessName) return { ok: false, status: 400, error: 'اسم العميل أو المحل مطلوب.' };
    const storeCode = normalizeStoreCode(input.storeCode || '');
    if (stmt.getInstanceByCode.get(storeCode)) {
      return { ok: false, status: 409, error: `كود النسخة "${storeCode}" مستخدم بالفعل.` };
    }
    const plan = ALLOWED_PLANS.has(input.plan) ? input.plan : 'pro';
    const status = ALLOWED_STATUS.has(input.status) ? input.status : plan === 'trial' ? 'trialing' : 'active';
    const deploymentType = ['desktop', 'vps', 'cloud', 'local'].includes(input.deploymentType)
      ? input.deploymentType
      : 'desktop';
    const graceDays = Math.min(60, Math.max(0, safeInt(input.graceDays, GRACE_DAYS_DEFAULT)));
    const days = safeInt(input.validDays, plan === 'trial' ? 14 : 365);
    const expiresAt = input.expiresAt
      ? String(input.expiresAt)
      : new Date(Date.now() + Math.max(1, days) * 86400000).toISOString();
    const rawToken = generateRawToken();
    const now = new Date().toISOString();
    const id = `inst_${crypto.randomUUID()}`;

    stmt.insertInstance.run(
      id,
      storeCode,
      businessName,
      cleanStr(input.ownerName, 100),
      cleanStr(input.ownerPhone, 40),
      cleanStr(input.ownerEmail, 120),
      cleanStr(input.city, 80),
      deploymentType,
      plan,
      status,
      graceDays,
      expiresAt,
      cleanStr(input.notes, 600),
      tokenFingerprint(rawToken),
      hashInstanceToken(rawToken),
      rawToken.slice(0, 11) + '…',
      now,
      now
    );
    audit(actor, 'instance.create', id, { storeCode, businessName, plan });
    return {
      ok: true,
      instance: mapInstanceRow(stmt.getInstanceById.get(id)),
      token: rawToken, // returned ONCE only
    };
  }

  function updateInstance(id, patch = {}, actor = 'hq-admin') {
    const row = stmt.getInstanceById.get(id);
    if (!row) return null;
    const now = new Date().toISOString();
    let expiresAt = row.expires_at;
    if (patch.extendDays !== undefined) {
      const addDays = safeNum(patch.extendDays, 0);
      if (addDays !== 0) {
        const base = expiresAt && Date.parse(expiresAt) > Date.now() ? Date.parse(expiresAt) : Date.now();
        expiresAt = new Date(base + addDays * 86400000).toISOString();
      }
    } else if (patch.expiresAt !== undefined) {
      expiresAt = patch.expiresAt ? String(patch.expiresAt) : null;
    }

    const plan = patch.plan && ALLOWED_PLANS.has(patch.plan) ? patch.plan : row.plan;
    const status = patch.status && ALLOWED_STATUS.has(patch.status) ? patch.status : row.status;
    const graceDays =
      patch.graceDays !== undefined
        ? Math.min(60, Math.max(0, safeInt(patch.graceDays, row.grace_days)))
        : row.grace_days;
    const businessName =
      patch.businessName !== undefined ? cleanStr(patch.businessName, 100) || row.business_name : row.business_name;
    const ownerName = patch.ownerName !== undefined ? cleanStr(patch.ownerName, 100) : row.owner_name;
    const ownerPhone = patch.ownerPhone !== undefined ? cleanStr(patch.ownerPhone, 40) : row.owner_phone;
    const ownerEmail = patch.ownerEmail !== undefined ? cleanStr(patch.ownerEmail, 120) : row.owner_email;
    const city = patch.city !== undefined ? cleanStr(patch.city, 80) : row.city;
    const suspendReason =
      patch.suspendReason !== undefined
        ? cleanStr(patch.suspendReason, 300)
        : status === 'active' || status === 'trialing'
          ? ''
          : row.suspend_reason;
    const notes = patch.notes !== undefined ? cleanStr(patch.notes, 600) : row.notes;

    db.prepare(
      `
      UPDATE instances SET
        business_name = ?, owner_name = ?, owner_phone = ?, owner_email = ?, city = ?,
        plan = ?, status = ?, grace_days = ?, expires_at = ?, suspend_reason = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `
    ).run(
      businessName,
      ownerName,
      ownerPhone,
      ownerEmail,
      city,
      plan,
      status,
      graceDays,
      expiresAt,
      suspendReason,
      notes,
      now,
      id
    );

    queueCommand(id, 'set_policy', { plan, status, expiresAt, graceDays, suspendReason }, actor);
    audit(actor, 'instance.update', id, { plan, status, expiresAt, extendDays: patch.extendDays, suspendReason });
    return mapInstanceRow(stmt.getInstanceById.get(id));
  }

  function rotateToken(id, actor = 'hq-admin') {
    const row = stmt.getInstanceById.get(id);
    if (!row) return null;
    const rawToken = generateRawToken();
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE instances SET token_lookup = ?, token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?'
    ).run(tokenFingerprint(rawToken), hashInstanceToken(rawToken), rawToken.slice(0, 11) + '…', now, id);
    audit(actor, 'instance.token_rotate', id, {});
    return { token: rawToken, tokenHint: rawToken.slice(0, 11) + '…' };
  }

  function deleteInstance(id, actor = 'hq-admin') {
    const row = stmt.getInstanceById.get(id);
    if (!row) return false;
    stmt.deleteInstance.run(id);
    audit(actor, 'instance.delete', id, { storeCode: row.store_code, businessName: row.business_name });
    return true;
  }

  function authenticateInstance(rawToken) {
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.startsWith('dkhq_')) return null;
    const row = stmt.getInstanceByLookup.get(tokenFingerprint(rawToken));
    if (!row) return null;
    if (!verifyInstanceTokenHash(rawToken, row.token_hash)) return null;
    return row;
  }

  async function authenticateInstanceAsync(rawToken) {
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.startsWith('dkhq_')) return null;
    const row = stmt.getInstanceByLookup.get(tokenFingerprint(rawToken));
    if (!row) return null;
    if (!(await verifyInstanceTokenHashAsync(rawToken, row.token_hash))) return null;
    return row;
  }

  function queueCommand(instanceId, type, payload = {}, actor = 'hq-admin') {
    if (!ALLOWED_CMD_TYPES.has(type)) return { ok: false, status: 400, error: 'نوع الأمر غير صالح.' };
    if (!stmt.getInstanceById.get(instanceId)) return { ok: false, status: 404, error: 'النسخة غير موجودة.' };
    const id = `cmd_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    stmt.insertCmd.run(id, instanceId, type, JSON.stringify(payload || {}), 'pending', now);
    audit(actor, 'command.queue', instanceId, { commandId: id, type });
    return { ok: true, id, type, status: 'pending', createdAt: now };
  }

  function recordHeartbeat(row, body = {}, ip = '') {
    const now = new Date().toISOString();
    const day = now.slice(0, 10);
    const appVersion = cleanStr(body.appVersion, 40);
    const m = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
    const sanitizedMetrics = {
      salesTodayCount: safeInt(m.salesTodayCount),
      salesTodayTotal: Math.round(safeNum(m.salesTodayTotal) * 100) / 100,
      salesMonthCount: safeInt(m.salesMonthCount),
      salesMonthTotal: Math.round(safeNum(m.salesMonthTotal) * 100) / 100,
      productsCount: safeInt(m.productsCount),
      lowStockCount: safeInt(m.lowStockCount),
      staffCount: safeInt(m.staffCount),
      activeSessions: safeInt(m.activeSessions),
      syncDevices: safeInt(m.syncDevices),
      dbBytes: safeInt(m.dbBytes),
      memoryMb: Math.round(safeNum(m.memoryMb) * 10) / 10,
      uptimeSec: safeInt(m.uptimeSec),
      avgLatencyMs: Math.round(safeNum(m.avgLatencyMs) * 10) / 10,
      businessName: cleanStr(m.businessName, 100),
      currency: cleanStr(m.currency, 16),
      storageKind: cleanStr(m.storageKind, 20),
    };

    db.exec('BEGIN IMMEDIATE');
    try {
      stmt.insertHb.run(row.id, appVersion, cleanStr(ip, 60), JSON.stringify(sanitizedMetrics), now);
      stmt.trimHb.run(row.id, row.id);

      const errs = Array.isArray(body.errors) ? body.errors.slice(0, 20) : [];
      let ingestedErrCount = 0;
      for (const e of errs) {
        const msg = cleanStr(e?.message, 400);
        if (!msg) continue;
        const route = cleanStr(e?.route, 120);
        const source = cleanStr(e?.source, 40) || 'server';
        const level = e?.level === 'warn' ? 'warn' : 'error';
        const fp = crypto
          .createHash('sha1')
          .update(`${source}|${route}|${msg.slice(0, 120)}`)
          .digest('hex')
          .slice(0, 16);
        const cnt = Math.max(1, safeInt(e?.count, 1));
        const existing = stmt.findOpenErr.get(row.id, fp);
        if (existing) stmt.bumpErr.run(cnt, now, msg, route, existing.id);
        else stmt.insertErr.run(`err_${crypto.randomUUID()}`, row.id, fp, level, source, msg, route, cnt, now, now);
        ingestedErrCount += cnt;
      }

      const openErrRow = stmt.countOpenErr.get(row.id);
      const openErrCount = safeInt(openErrRow?.c);

      db.prepare(
        `
        UPDATE instances SET
          app_version = COALESCE(NULLIF(?, ''), app_version),
          last_seen_at = ?,
          last_ip = ?,
          last_metrics_json = ?,
          open_errors = ?,
          updated_at = ?
        WHERE id = ?
      `
      ).run(appVersion, now, cleanStr(ip, 60), JSON.stringify(sanitizedMetrics), openErrCount, now, row.id);

      stmt.upsertDaily.run(
        row.id,
        day,
        sanitizedMetrics.salesTodayCount,
        sanitizedMetrics.salesTodayTotal,
        sanitizedMetrics.productsCount,
        sanitizedMetrics.staffCount,
        sanitizedMetrics.activeSessions + sanitizedMetrics.syncDevices,
        ingestedErrCount,
        sanitizedMetrics.dbBytes,
        now
      );

      const acks = Array.isArray(body.ackedCommandIds) ? body.ackedCommandIds.slice(0, 30) : [];
      for (const cid of acks) stmt.ackCmd.run(now, String(cid), row.id);

      const pending = stmt.pendingCmds.all(row.id);
      const commands = pending.map((c) => {
        stmt.markCmdDelivered.run(now, c.id);
        let payload = {};
        try {
          payload = JSON.parse(c.payload_json || '{}');
        } catch {
          payload = {};
        }
        return { id: c.id, type: c.type, payload, createdAt: c.created_at };
      });

      db.exec('COMMIT');

      const refreshed = stmt.getInstanceById.get(row.id);
      const broadcasts = stmt.activeBroadcastsFor.all(now, row.id, refreshed.plan);
      const policy = {
        storeCode: refreshed.store_code,
        plan: refreshed.plan,
        status: refreshed.status,
        expiresAt: refreshed.expires_at,
        graceDays: safeInt(refreshed.grace_days, GRACE_DAYS_DEFAULT),
        suspendReason: refreshed.suspend_reason || '',
        issuedAt: now,
      };
      return { ok: true, serverTime: now, policy, commands, broadcasts };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  function listInstances() {
    const now = Date.now();
    return stmt.listInstances.all().map((r) => mapInstanceRow(r, now));
  }

  function getInstanceDetail(id) {
    const row = stmt.getInstanceById.get(id);
    if (!row) return null;
    return {
      instance: mapInstanceRow(row),
      heartbeats: stmt.recentHb.all(id, 30).map((h) => {
        let payload = {};
        try {
          payload = JSON.parse(h.payload_json || '{}');
        } catch {
          payload = {};
        }
        return { id: h.id, appVersion: h.app_version, ip: h.ip, metrics: payload, receivedAt: h.received_at };
      }),
      dailyMetrics: stmt.getDaily.all(id, 30).map((d) => ({
        day: d.day,
        salesCount: d.sales_count,
        salesTotal: d.sales_total,
        productsCount: d.products_count,
        staffCount: d.staff_count,
        devicesOnline: d.devices_online,
        errorsCount: d.errors_count,
        dbBytes: d.db_bytes,
      })),
      errors: stmt.listErrsForInst.all(id, 50).map((e) => ({
        id: e.id,
        level: e.level,
        source: e.source,
        message: e.message,
        route: e.route,
        count: e.count,
        firstSeenAt: e.first_seen_at,
        lastSeenAt: e.last_seen_at,
        resolved: Boolean(e.resolved),
        resolvedAt: e.resolved_at,
      })),
      commands: stmt.listCmdsForInst.all(id).map((c) => {
        let payload = {};
        try {
          payload = JSON.parse(c.payload_json || '{}');
        } catch {
          payload = {};
        }
        return {
          id: c.id,
          type: c.type,
          payload,
          status: c.status,
          createdAt: c.created_at,
          deliveredAt: c.delivered_at,
          ackedAt: c.acked_at,
        };
      }),
    };
  }

  function getOverview() {
    const list = listInstances();
    const openErrorsList = stmt.listErrs.all(0, 50);
    const alerts = [];
    let online = 0;
    let offline = 0;
    let attention = 0;
    let suspended = 0;
    let salesTodayTotal = 0;
    let salesTodayCount = 0;
    let totalDevices = 0;

    for (const inst of list) {
      salesTodayTotal += safeNum(inst.metrics?.salesTodayTotal);
      salesTodayCount += safeInt(inst.metrics?.salesTodayCount);
      totalDevices += safeInt(inst.metrics?.activeSessions) + safeInt(inst.metrics?.syncDevices);
      if (inst.isOnline && inst.status !== 'suspended' && inst.status !== 'killed' && inst.status !== 'read_only')
        online += 1;
      if (inst.health === 'suspended' || inst.health === 'read_only') suspended += 1;
      else if (inst.health === 'offline' || inst.health === 'never') offline += 1;
      if (inst.isStale || inst.isExpired || inst.hasErrors || (inst.daysLeft !== null && inst.daysLeft <= 7)) {
        attention += 1;
      }
      if (inst.hasErrors) {
        alerts.push({
          kind: 'error',
          severity: 'critical',
          instanceId: inst.id,
          businessName: inst.businessName,
          storeCode: inst.storeCode,
          message: `${inst.openErrors} عطل مفتوح يحتاج مراجعة`,
        });
      }
      if (inst.isExpired) {
        alerts.push({
          kind: 'expired',
          severity: 'critical',
          instanceId: inst.id,
          businessName: inst.businessName,
          storeCode: inst.storeCode,
          message: 'انتهت صلاحية الاشتراك',
        });
      } else if (inst.daysLeft !== null && inst.daysLeft <= 7 && inst.daysLeft >= 0) {
        alerts.push({
          kind: 'expiring',
          severity: 'warning',
          instanceId: inst.id,
          businessName: inst.businessName,
          storeCode: inst.storeCode,
          message: `متبقي ${inst.daysLeft} يوم على انتهاء الاشتراك`,
        });
      }
      if (inst.isStale && inst.status !== 'suspended' && inst.status !== 'killed') {
        alerts.push({
          kind: 'stale',
          severity: 'warning',
          instanceId: inst.id,
          businessName: inst.businessName,
          storeCode: inst.storeCode,
          message: 'لا يوجد نبض منذ أكثر من 24 ساعة',
        });
      }
    }

    return {
      summary: {
        totalInstances: list.length,
        online,
        offline,
        attention,
        suspended,
        openErrors: openErrorsList.length,
        salesTodayCount,
        salesTodayTotal: Math.round(salesTodayTotal * 100) / 100,
        totalDevices,
      },
      instances: list,
      alerts: alerts.slice(0, 40),
      errors: openErrorsList.map((e) => ({
        id: e.id,
        instanceId: e.instance_id,
        businessName: e.business_name,
        storeCode: e.store_code,
        level: e.level,
        source: e.source,
        message: e.message,
        route: e.route,
        count: e.count,
        lastSeenAt: e.last_seen_at,
        resolved: Boolean(e.resolved),
      })),
      broadcasts: listBroadcasts(),
    };
  }

  function resolveError(errorId, actor = 'hq-admin') {
    const err = stmt.getErrById.get(errorId);
    if (!err) return null;
    const now = new Date().toISOString();
    stmt.resolveErr.run(now, errorId);
    const open = safeInt(stmt.countOpenErr.get(err.instance_id)?.c);
    stmt.syncOpenErr.run(open, err.instance_id);
    audit(actor, 'error.resolve', err.instance_id, { errorId });
    return { ok: true, id: errorId, resolvedAt: now };
  }

  function listErrors({ includeResolved = false, limit = 100 } = {}) {
    return stmt.listErrs.all(includeResolved ? 1 : 0, Math.min(200, Math.max(1, safeInt(limit, 100)))).map((e) => ({
      id: e.id,
      instanceId: e.instance_id,
      businessName: e.business_name,
      storeCode: e.store_code,
      level: e.level,
      source: e.source,
      message: e.message,
      route: e.route,
      count: e.count,
      firstSeenAt: e.first_seen_at,
      lastSeenAt: e.last_seen_at,
      resolved: Boolean(e.resolved),
      resolvedAt: e.resolved_at,
    }));
  }

  return {
    kind: 'sqlite-wal',
    dbPath,
    createInstance,
    updateInstance,
    rotateToken,
    deleteInstance,
    authenticateInstance,
    authenticateInstanceAsync,
    recordHeartbeat,
    listInstances,
    getInstanceDetail,
    getOverview,
    queueCommand,
    listErrors,
    resolveError,
    createBroadcast,
    listBroadcasts,
    deleteBroadcast,
    listAudit,
    recordLicense,
    listLicenses,
    revokeLicense,
    close() {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        /* ignore */
      }
      try {
        db.close();
      } catch {
        /* ignore */
      }
    },
  };
}
