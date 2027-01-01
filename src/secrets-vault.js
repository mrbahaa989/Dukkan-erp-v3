// Authenticated AES-256-GCM encryption vault for per-store integration secrets
// (ETA Client ID/Secret, POS Pre-shared Key, Signer/HSM tokens, cloud backup keys).
// Secrets are encrypted at rest inside SQLite and NEVER returned in plaintext to browsers.
import crypto from 'node:crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

let warnedLocalVaultKey = false;

/** Inspect vault master key posture without ever returning any secret material. */
export function getVaultKeyStatus(data, env = process.env) {
  const fromEnv = String(env.DUKKAN_VAULT_KEY || '').trim();
  const requireExternal = String(env.REQUIRE_EXTERNAL_VAULT_KEY || '').trim() === 'true';
  if (fromEnv) {
    const strong = fromEnv.length >= 32;
    return {
      mode: 'external_env',
      external: true,
      strong,
      requireExternal,
      status: strong ? 'ready' : 'partial',
      note: strong
        ? 'مفتاح خزنة الأسرار مضبوط خارج قاعدة البيانات عبر متغير بيئة.'
        : 'مفتاح DUKKAN_VAULT_KEY أقصر من 32 حرفاً؛ يُنصح بمفتاح عشوائي أطول.',
    };
  }
  const hasLocal = Boolean(data?.meta?.vaultKey);
  return {
    mode: hasLocal ? 'local_db_generated' : 'uninitialized',
    external: false,
    strong: false,
    requireExternal,
    status: requireExternal ? 'error' : 'warning',
    note: requireExternal
      ? 'تم تفعيل REQUIRE_EXTERNAL_VAULT_KEY=true ويجب ضبط DUKKAN_VAULT_KEY في بيئة التشغيل.'
      : 'مفتاح الخزنة غير مضبوط في البيئة؛ يُفضّل ضبط DUKKAN_VAULT_KEY خارج قاعدة البيانات في الإنتاج.',
  };
}

function deriveMasterKey(data, env = process.env) {
  const fromEnv = String(env.DUKKAN_VAULT_KEY || '').trim();
  if (fromEnv) {
    return crypto.createHash('sha256').update(fromEnv, 'utf8').digest();
  }
  if (String(env.REQUIRE_EXTERNAL_VAULT_KEY || '').trim() === 'true') {
    throw new Error('يجب ضبط متغير البيئة DUKKAN_VAULT_KEY عند تفعيل REQUIRE_EXTERNAL_VAULT_KEY=true.');
  }
  if (env.NODE_ENV === 'production' && !warnedLocalVaultKey) {
    warnedLocalVaultKey = true;
    console.warn(
      '[secrets-vault] DUKKAN_VAULT_KEY is not set in production; falling back to a DB-stored key. Set DUKKAN_VAULT_KEY externally before handling live credentials.'
    );
  }
  data.meta ||= {};
  if (!data.meta.vaultKey) {
    data.meta.vaultKey = crypto.randomBytes(32).toString('hex');
  }
  return crypto.createHash('sha256').update(String(data.meta.vaultKey), 'utf8').digest();
}

/** Encrypt a UTF-8 plaintext secret string into a versioned base64 envelope. */
export function encryptSecret(plaintext, data, env = process.env) {
  const text = String(plaintext ?? '');
  if (!text) return '';
  const key = deriveMasterKey(data, env);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/** Decrypt a versioned AES-256-GCM envelope. Returns '' on empty or tampered ciphertext. */
export function decryptSecret(envelope, data, env = process.env) {
  const raw = String(envelope ?? '').trim();
  if (!raw) return '';
  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const key = deriveMasterKey(data, env);
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ct = Buffer.from(parts[3], 'base64url');
    if (iv.length !== IV_LEN || tag.length !== TAG_LEN) return '';
    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/** Return a safe masked representation of a secret for UI display (never plaintext). */
export function maskSecret(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(10, s.length - 4))}${s.slice(-4)}`;
}

function scryptAsync(passphrase, salt, keylen) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(passphrase, salt, keylen, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

function packBackupEnvelope(buffer, key, salt) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    format: 'dukkan-encrypted-backup',
    version: 1,
    alg: 'aes-256-gcm',
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
    createdAt: new Date().toISOString(),
  });
}

function parseBackupEnvelope(envelopeJson, passphrase) {
  const env = typeof envelopeJson === 'string' ? JSON.parse(envelopeJson) : envelopeJson;
  if (!env || env.format !== 'dukkan-encrypted-backup' || env.version !== 1) {
    throw new Error('صيغة ملف النسخة المشفرة غير صالحة.');
  }
  const pass = String(passphrase || '');
  if (!pass) throw new Error('كلمة مرور فك التشفير مطلوبة.');
  return {
    pass,
    salt: Buffer.from(env.salt, 'base64'),
    iv: Buffer.from(env.iv, 'base64'),
    tag: Buffer.from(env.tag, 'base64'),
    ct: Buffer.from(env.data, 'base64'),
  };
}

/** Encrypt a JSON backup buffer with AES-256-GCM using a user passphrase (scrypt KDF). */
export function encryptBackupPayload(buffer, passphrase) {
  const pass = String(passphrase || '');
  if (pass.length < 8) throw new Error('كلمة مرور تشفير النسخة الاحتياطية يجب أن تكون 8 أحرف على الأقل.');
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pass, salt, 32);
  return packBackupEnvelope(buffer, key, salt);
}

/** Async non-blocking variant of encryptBackupPayload for HTTP route handlers. */
export async function encryptBackupPayloadAsync(buffer, passphrase) {
  const pass = String(passphrase || '');
  if (pass.length < 8) throw new Error('كلمة مرور تشفير النسخة الاحتياطية يجب أن تكون 8 أحرف على الأقل.');
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(pass, salt, 32);
  return packBackupEnvelope(buffer, key, salt);
}

/** Decrypt an encrypted backup JSON envelope back to raw Buffer. */
export function decryptBackupPayload(envelopeJson, passphrase) {
  const { pass, salt, iv, tag, ct } = parseBackupEnvelope(envelopeJson, passphrase);
  const key = crypto.scryptSync(pass, salt, 32);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

/** Async non-blocking variant of decryptBackupPayload for HTTP route handlers. */
export async function decryptBackupPayloadAsync(envelopeJson, passphrase) {
  const { pass, salt, iv, tag, ct } = parseBackupEnvelope(envelopeJson, passphrase);
  const key = await scryptAsync(pass, salt, 32);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}
