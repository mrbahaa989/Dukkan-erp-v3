// Backup download, SQLite snapshot export, integrity verification, and tamper-safe
// restore routes extracted from src/routes-admin.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { send, readJson } from './http.js';
import { readKey } from './license.js';
import { ensureAuditAndShifts } from './audit-shifts.js';
import { ensureSyncState } from './sync-protocol.js';
import { verifySnapshot, resolveSafeBackupPath, BACKUP_RETENTION_DAYS } from './backups-helper.js';

export function createAdminBackupHandlers({
  data,
  dataDir,
  store,
  flush,
  today,
  books,
  writeBackup,
  backupDirPath,
  listBackups,
}) {
  return async function handleAdminBackup(req, res, p, method, owner, ownerOnly) {
    const backupDir = backupDirPath();
    let m;

    if (p === '/api/backup' && method === 'GET') {
      if (!owner) return ownerOnly();
      flush();
      return send(res, 200, JSON.stringify(data), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="dukkan-backup-${today()}.json"`,
      });
    }
    if (p === '/api/backup.db' && method === 'GET') {
      if (!owner) return ownerOnly();
      if (store.kind !== 'sqlite')
        return send(res, 404, { error: 'Not available: this installation uses the JSON store' });
      flush();
      const tmpFile = path.join(dataDir, `.snapshot-${crypto.randomUUID()}.db`);
      try {
        store.snapshotTo(tmpFile);
        return send(res, 200, fs.readFileSync(tmpFile), {
          'content-type': 'application/vnd.sqlite3',
          'content-disposition': `attachment; filename="dukkan-backup-${today()}.db"`,
        });
      } finally {
        fs.rmSync(tmpFile, { force: true });
      }
    }
    if (p === '/api/backups' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { backups: listBackups(), retentionDays: BACKUP_RETENTION_DAYS });
    }
    if (p === '/api/backups' && method === 'POST') {
      if (!owner) return ownerOnly();
      flush();
      const f = writeBackup('manual');
      return send(res, 201, { file: f, backups: listBackups() });
    }
    if ((m = p.match(/^\/api\/backups\/([^/]+)\/verify$/)) && method === 'POST') {
      if (!owner) return ownerOnly();
      let decoded = m[1];
      try {
        decoded = decodeURIComponent(m[1]);
      } catch {
        /* keep raw */
      }
      const v = verifySnapshot(backupDir, decoded);
      if (!v.ok) return send(res, v.status || 400, { ok: false, tampered: Boolean(v.tampered), error: v.error });
      return send(res, 200, {
        ok: true,
        file: v.file,
        size: v.size,
        sha256: v.sha256,
        verifiedManifest: v.verifiedManifest,
        origin: v.origin,
        products: v.products,
        sales: v.sales,
      });
    }
    if ((m = p.match(/^\/api\/backups\/([^/]+)$/)) && method === 'GET') {
      if (!owner) return ownerOnly();
      let decoded = m[1];
      try {
        decoded = decodeURIComponent(m[1]);
      } catch {
        /* keep raw */
      }
      const safe = resolveSafeBackupPath(backupDir, decoded);
      if (!safe || !fs.existsSync(safe.path)) return send(res, 404, { error: 'النسخة مش موجودة' });
      return send(res, 200, fs.readFileSync(safe.path), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${safe.file.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      });
    }
    if (p === '/api/restore' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      let snap = b.data;
      if (b.file) {
        const checked = verifySnapshot(backupDir, b.file);
        if (!checked.ok) {
          return send(res, checked.status || 400, { error: checked.error, tampered: Boolean(checked.tampered) });
        }
        snap = checked.data;
      }
      if (
        !snap ||
        typeof snap !== 'object' ||
        !snap.admin ||
        !snap.meta?.secret ||
        !Array.isArray(snap.products) ||
        !Array.isArray(snap.sales)
      ) {
        return send(res, 400, { error: 'الملف ده مش نسخة احتياطية صالحة من دكان' });
      }
      const safetyFile = writeBackup('before-restore');
      const prevSettings = { ...data.settings };
      // Protect trial start timestamp & active signed license against rollback via modified backup
      const prevCreatedAt = data.meta?.createdAt || '';
      const prevLicense = data.license && readKey(data.license.key) ? data.license : null;
      for (const k of Object.keys(data)) delete data[k];
      Object.assign(data, snap);
      if (prevCreatedAt) {
        const prevMs = Date.parse(prevCreatedAt);
        const snapMs = Date.parse(data.meta?.createdAt || '');
        if (!Number.isNaN(prevMs) && (Number.isNaN(snapMs) || prevMs < snapMs)) {
          data.meta = { ...(data.meta || {}), createdAt: prevCreatedAt };
        }
      }
      if (prevLicense && !(data.license && readKey(data.license.key))) {
        data.license = prevLicense;
      }
      if (!Array.isArray(data.users)) data.users = [];
      data.sessions = [];
      // An older or partial backup may lack keys the server needs (e.g. hookKey); keep the current ones.
      data.settings = { ...prevSettings, ...(data.settings || {}) };
      if (!data.settings.hookKey) data.settings.hookKey = prevSettings.hookKey;
      for (const k of ['moves', 'processedOrders', 'whatsappMessages']) if (!Array.isArray(data[k])) data[k] = [];
      ensureSyncState(data);
      ensureAuditAndShifts(data);
      books.ensure();
      flush();
      store.checkpoint?.();
      return send(res, 200, {
        ok: true,
        safetyFile,
        products: data.products.length,
        sales: data.sales.length,
        relogin: true,
      });
    }

    return false;
  };
}
