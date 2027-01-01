// Schema DDL, prepared statements, token cryptography, and row mappers for Dukkan HQ store.
import crypto from 'node:crypto';

export const OFFLINE_AFTER_MS = 10 * 60 * 1000; // 10 min without heartbeat -> offline
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000; // 24h without heartbeat -> stale alert
export const GRACE_DAYS_DEFAULT = 7;

export const ALLOWED_PLANS = new Set(['trial', 'starter', 'pro', 'business', 'scale', 'enterprise']);
export const ALLOWED_STATUS = new Set(['active', 'trialing', 'read_only', 'suspended', 'killed', 'cancelled']);
export const ALLOWED_CMD_TYPES = new Set(['notice', 'set_policy', 'sync_now', 'force_logout', 'suspend', 'resume']);

function scryptAsync(secret, salt, keylen) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(secret, salt, keylen, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

export function hashInstanceToken(rawToken) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(String(rawToken || ''), salt, 32).toString('hex');
  return `scrypt:${salt}:${key}`;
}

export async function hashInstanceTokenAsync(rawToken) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = (await scryptAsync(String(rawToken || ''), salt, 32)).toString('hex');
  return `scrypt:${salt}:${key}`;
}

export function verifyInstanceTokenHash(rawToken, stored) {
  if (!rawToken || !stored || !String(stored).startsWith('scrypt:')) return false;
  const parts = String(stored).split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  try {
    const derived = crypto.scryptSync(String(rawToken), salt, 32);
    const expected = Buffer.from(hex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function verifyInstanceTokenHashAsync(rawToken, stored) {
  if (!rawToken || !stored || !String(stored).startsWith('scrypt:')) return false;
  const parts = String(stored).split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  try {
    const derived = await scryptAsync(String(rawToken), salt, 32);
    const expected = Buffer.from(hex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function tokenFingerprint(rawToken) {
  return crypto
    .createHash('sha256')
    .update(String(rawToken || ''))
    .digest('hex')
    .slice(0, 16);
}

export const cleanStr = (v, max = 160) =>
  String(v ?? '')
    .trim()
    .slice(0, max);

export const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export const safeInt = (v, fallback = 0) => Math.max(0, Math.floor(safeNum(v, fallback)));

export function computeHealth(row, now = Date.now()) {
  const lastMs = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  const ageMs = lastMs ? Math.max(0, now - lastMs) : Infinity;
  const isOnline = lastMs > 0 && ageMs <= OFFLINE_AFTER_MS;
  const isStale = lastMs > 0 && ageMs > STALE_AFTER_MS;
  const expiresMs = row.expires_at ? Date.parse(row.expires_at) : 0;
  const daysLeft = expiresMs ? Math.ceil((expiresMs - now) / 86400000) : null;
  const isExpired = expiresMs > 0 && expiresMs < now;
  const hasErrors = safeInt(row.open_errors) > 0;

  let badge = 'never';
  if (row.status === 'killed' || row.status === 'suspended' || row.status === 'cancelled') badge = 'suspended';
  else if (row.status === 'read_only') badge = 'read_only';
  else if (isExpired) badge = 'expired';
  else if (hasErrors) badge = 'error';
  else if (isOnline) badge = 'online';
  else if (isStale || (lastMs > 0 && !isOnline)) badge = 'offline';

  return {
    isOnline,
    isStale,
    isExpired,
    daysLeft,
    hasErrors,
    health: badge,
    ageMs: Number.isFinite(ageMs) ? ageMs : null,
  };
}

export function mapInstanceRow(row, now = Date.now()) {
  if (!row) return null;
  let metrics = {};
  try {
    metrics = row.last_metrics_json ? JSON.parse(row.last_metrics_json) : {};
  } catch {
    metrics = {};
  }
  const health = computeHealth(row, now);
  return {
    id: row.id,
    storeCode: row.store_code,
    businessName: row.business_name,
    ownerName: row.owner_name || '',
    ownerPhone: row.owner_phone || '',
    ownerEmail: row.owner_email || '',
    city: row.city || '',
    deploymentType: row.deployment_type || 'desktop',
    plan: row.plan || 'pro',
    status: row.status || 'active',
    appVersion: row.app_version || '',
    graceDays: safeInt(row.grace_days, GRACE_DAYS_DEFAULT),
    expiresAt: row.expires_at || null,
    suspendReason: row.suspend_reason || '',
    notes: row.notes || '',
    lastSeenAt: row.last_seen_at || null,
    lastIp: row.last_ip || '',
    openErrors: safeInt(row.open_errors),
    tokenHint: row.token_prefix || '',
    metrics,
    ...health,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function initHqSchemaAndStatements(db) {
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA temp_store = MEMORY');
  db.exec('PRAGMA cache_size = -16000');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS instances (
      id TEXT PRIMARY KEY,
      store_code TEXT NOT NULL UNIQUE,
      business_name TEXT NOT NULL,
      owner_name TEXT DEFAULT '',
      owner_phone TEXT DEFAULT '',
      owner_email TEXT DEFAULT '',
      city TEXT DEFAULT '',
      deployment_type TEXT DEFAULT 'desktop',
      plan TEXT DEFAULT 'pro',
      status TEXT DEFAULT 'active',
      grace_days INTEGER DEFAULT 7,
      expires_at TEXT,
      suspend_reason TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      token_lookup TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL,
      token_prefix TEXT DEFAULT '',
      app_version TEXT DEFAULT '',
      last_seen_at TEXT,
      last_ip TEXT DEFAULT '',
      last_metrics_json TEXT DEFAULT '{}',
      open_errors INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_instances_status ON instances(status);
    CREATE INDEX IF NOT EXISTS idx_instances_last_seen ON instances(last_seen_at);

    CREATE TABLE IF NOT EXISTS heartbeats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      app_version TEXT DEFAULT '',
      ip TEXT DEFAULT '',
      payload_json TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hb_inst_time ON heartbeats(instance_id, received_at DESC);

    CREATE TABLE IF NOT EXISTS metrics_daily (
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      sales_count INTEGER DEFAULT 0,
      sales_total REAL DEFAULT 0,
      products_count INTEGER DEFAULT 0,
      staff_count INTEGER DEFAULT 0,
      devices_online INTEGER DEFAULT 0,
      errors_count INTEGER DEFAULT 0,
      db_bytes INTEGER DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (instance_id, day)
    );

    CREATE TABLE IF NOT EXISTS errors (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      level TEXT DEFAULT 'error',
      source TEXT DEFAULT 'server',
      message TEXT NOT NULL,
      route TEXT DEFAULT '',
      count INTEGER DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      resolved INTEGER DEFAULT 0,
      resolved_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_err_inst_fp ON errors(instance_id, fingerprint, resolved);
    CREATE INDEX IF NOT EXISTS idx_err_open ON errors(resolved, last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS commands (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      payload_json TEXT DEFAULT '{}',
      status TEXT DEFAULT 'pending',
      created_at TEXT NOT NULL,
      delivered_at TEXT,
      acked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cmd_inst_status ON commands(instance_id, status);

    CREATE TABLE IF NOT EXISTS broadcasts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT DEFAULT 'info',
      target_plan TEXT DEFAULT 'all',
      target_instance_id TEXT DEFAULT '',
      active INTEGER DEFAULT 1,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      detail_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS licenses (
      id TEXT PRIMARY KEY,
      store_code TEXT DEFAULT '',
      shop_name TEXT NOT NULL,
      plan TEXT DEFAULT 'enterprise',
      status TEXT DEFAULT 'pending_sign',
      days INTEGER DEFAULT 365,
      expires_at TEXT NOT NULL,
      max_branches INTEGER,
      max_users INTEGER,
      signed_preview TEXT DEFAULT '',
      payload_json TEXT NOT NULL,
      note TEXT DEFAULT '',
      created_by TEXT DEFAULT 'hq-admin',
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status, created_at DESC);
  `);

  return {
    insertInstance: db.prepare(`
      INSERT INTO instances (
        id, store_code, business_name, owner_name, owner_phone, owner_email, city,
        deployment_type, plan, status, grace_days, expires_at, notes,
        token_lookup, token_hash, token_prefix, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    getInstanceById: db.prepare('SELECT * FROM instances WHERE id = ?'),
    getInstanceByCode: db.prepare('SELECT * FROM instances WHERE store_code = ?'),
    getInstanceByLookup: db.prepare('SELECT * FROM instances WHERE token_lookup = ?'),
    listInstances: db.prepare('SELECT * FROM instances ORDER BY COALESCE(last_seen_at, created_at) DESC'),
    deleteInstance: db.prepare('DELETE FROM instances WHERE id = ?'),
    insertHb: db.prepare(
      'INSERT INTO heartbeats (instance_id, app_version, ip, payload_json, received_at) VALUES (?, ?, ?, ?, ?)'
    ),
    trimHb: db.prepare(`
      DELETE FROM heartbeats
      WHERE instance_id = ? AND id NOT IN (
        SELECT id FROM heartbeats WHERE instance_id = ? ORDER BY id DESC LIMIT 120
      )
    `),
    recentHb: db.prepare(
      'SELECT id, app_version, ip, payload_json, received_at FROM heartbeats WHERE instance_id = ? ORDER BY id DESC LIMIT ?'
    ),
    upsertDaily: db.prepare(`
      INSERT INTO metrics_daily (instance_id, day, sales_count, sales_total, products_count, staff_count, devices_online, errors_count, db_bytes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(instance_id, day) DO UPDATE SET
        sales_count = excluded.sales_count,
        sales_total = excluded.sales_total,
        products_count = excluded.products_count,
        staff_count = excluded.staff_count,
        devices_online = excluded.devices_online,
        errors_count = excluded.errors_count,
        db_bytes = excluded.db_bytes,
        updated_at = excluded.updated_at
    `),
    getDaily: db.prepare('SELECT * FROM metrics_daily WHERE instance_id = ? ORDER BY day DESC LIMIT ?'),
    findOpenErr: db.prepare('SELECT * FROM errors WHERE instance_id = ? AND fingerprint = ? AND resolved = 0'),
    insertErr: db.prepare(`
      INSERT INTO errors (id, instance_id, fingerprint, level, source, message, route, count, first_seen_at, last_seen_at, resolved)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `),
    bumpErr: db.prepare('UPDATE errors SET count = count + ?, last_seen_at = ?, message = ?, route = ? WHERE id = ?'),
    countOpenErr: db.prepare('SELECT COUNT(*) AS c FROM errors WHERE instance_id = ? AND resolved = 0'),
    syncOpenErr: db.prepare('UPDATE instances SET open_errors = ? WHERE id = ?'),
    resolveErr: db.prepare('UPDATE errors SET resolved = 1, resolved_at = ? WHERE id = ?'),
    getErrById: db.prepare('SELECT * FROM errors WHERE id = ?'),
    listErrs: db.prepare(`
      SELECT e.*, i.business_name, i.store_code
      FROM errors e
      JOIN instances i ON i.id = e.instance_id
      WHERE (? = 1 OR e.resolved = 0)
      ORDER BY e.last_seen_at DESC
      LIMIT ?
    `),
    listErrsForInst: db.prepare(
      'SELECT * FROM errors WHERE instance_id = ? ORDER BY resolved ASC, last_seen_at DESC LIMIT ?'
    ),
    insertCmd: db.prepare(
      'INSERT INTO commands (id, instance_id, type, payload_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    pendingCmds: db.prepare(
      "SELECT * FROM commands WHERE instance_id = ? AND status = 'pending' ORDER BY created_at ASC LIMIT 20"
    ),
    markCmdDelivered: db.prepare("UPDATE commands SET status = 'delivered', delivered_at = ? WHERE id = ?"),
    ackCmd: db.prepare("UPDATE commands SET status = 'acked', acked_at = ? WHERE id = ? AND instance_id = ?"),
    listCmdsForInst: db.prepare('SELECT * FROM commands WHERE instance_id = ? ORDER BY created_at DESC LIMIT 30'),
    insertLicense: db.prepare(`
      INSERT INTO licenses (
        id, store_code, shop_name, plan, status, days, expires_at,
        max_branches, max_users, signed_preview, payload_json, note, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    getLicenseById: db.prepare('SELECT * FROM licenses WHERE id = ?'),
    listLicenses: db.prepare('SELECT * FROM licenses ORDER BY created_at DESC LIMIT ?'),
    revokeLicense: db.prepare("UPDATE licenses SET status = 'revoked', revoked_at = ? WHERE id = ?"),
    insertBroadcast: db.prepare(`
      INSERT INTO broadcasts (id, title, message, severity, target_plan, target_instance_id, active, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `),
    listBroadcasts: db.prepare('SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT 100'),
    deleteBroadcast: db.prepare('DELETE FROM broadcasts WHERE id = ?'),
    activeBroadcastsFor: db.prepare(`
      SELECT id, title, message, severity, created_at, expires_at
      FROM broadcasts
      WHERE active = 1
        AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
        AND (target_instance_id = '' OR target_instance_id = ?)
        AND (target_plan = 'all' OR target_plan = ?)
      ORDER BY created_at DESC
      LIMIT 10
    `),
    insertAudit: db.prepare(
      'INSERT INTO audit_log (actor, action, target_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    listAudit: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?'),
  };
}
