import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createAdminSyncHandlers } from '../src/routes-admin-sync.js';
import { createAdminBackupHandlers } from '../src/routes-admin-backups.js';
import { writeSnapshot, listSnapshots } from '../src/backups-helper.js';
import { createHqStore, OFFLINE_AFTER_MS, STALE_AFTER_MS, GRACE_DAYS_DEFAULT } from '../src/hq-store.js';
import { CODES, CHART, createBooks } from '../src/books.js';

function makeRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
    },
    end(chunk = '') {
      this.body = Buffer.isBuffer(chunk) ? chunk : String(chunk);
    },
    json() {
      return JSON.parse(String(this.body || '{}'));
    },
  };
  return res;
}

function makeReq(method, urlPath, { body = null, perms = [], actor = 'owner', headers = {} } = {}) {
  const payload = body == null ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = urlPath;
  req.actor = actor;
  req.perms = perms;
  req.headers = {
    host: '127.0.0.1:3000',
    ...(payload ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}),
    ...headers,
  };
  return req;
}

function makeSyncFixture() {
  let saves = 0;
  const data = {
    settings: { businessName: 'متجر اختبار', currency: 'EGP', taxRate: 14 },
    products: [],
    sales: [],
    warehouses: [{ id: 'wh-1', name: 'الفرع الرئيسي', code: 'MAIN' }],
    auditLogs: [],
    syncDevices: [],
    syncEvents: [],
    syncPairingCodes: [],
    syncCursor: 0,
  };
  const handler = createAdminSyncHandlers({
    data,
    env: {},
    save: () => {
      saves += 1;
    },
    books: { ensure() {} },
  });
  const call = async (method, urlPath, { owner = true, perms = [], body = null } = {}) => {
    const url = new URL(urlPath, 'http://127.0.0.1:3000');
    const req = makeReq(method, urlPath, { body, perms, actor: owner ? 'owner' : 'cashier' });
    const res = makeRes();
    let ownerDenied = false;
    const ownerOnly = () => {
      ownerDenied = true;
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'owner only' }));
    };
    const out = await handler(req, res, url, url.pathname, method, owner, ownerOnly);
    return { out, res, ownerDenied, saves };
  };
  return { data, call, getSaves: () => saves };
}

test('routes-admin-sync enforces owner/permission gates and handles pairing, devices, pull, status, and branches summary', async () => {
  const { call, getSaves } = makeSyncFixture();

  // Unmatched path returns false
  const unmatched = await call('GET', '/api/something-else');
  assert.equal(unmatched.out, false);

  // Non-owner blocked on owner-only sync endpoints
  for (const [m, p] of [
    ['GET', '/api/sync/devices'],
    ['POST', '/api/sync/devices'],
    ['GET', '/api/sync/pair/codes'],
    ['POST', '/api/sync/pair/code'],
  ]) {
    const r = await call(m, p, { owner: false, perms: ['sell'], body: {} });
    assert.equal(r.res.statusCode, 403, `Expected 403 for ${m} ${p}`);
    assert.equal(r.ownerDenied, true);
  }

  // Non-owner without sell permission blocked on status/pull
  const deniedStatus = await call('GET', '/api/sync/status', { owner: false, perms: [] });
  assert.equal(deniedStatus.res.statusCode, 403);

  // Non-owner without reports permission blocked on branches summary
  const deniedBranches = await call('GET', '/api/branches/summary', { owner: false, perms: ['sell'] });
  assert.equal(deniedBranches.res.statusCode, 403);

  // Owner creates, lists, and revokes a pairing code
  const pairCreate = await call('POST', '/api/sync/pair/code', {
    owner: true,
    body: { label: 'كاشير 2', role: 'cashier' },
  });
  assert.equal(pairCreate.res.statusCode, 201);
  const pairJson = pairCreate.res.json();
  assert.ok(pairJson.id && pairJson.code && pairJson.pairingUrl);

  const pairList = await call('GET', '/api/sync/pair/codes', { owner: true });
  assert.equal(pairList.res.statusCode, 200);
  assert.equal(pairList.res.json().codes.length, 1);

  const pairDel = await call('DELETE', `/api/sync/pair/codes/${pairJson.id}`, { owner: true });
  assert.equal(pairDel.res.statusCode, 200);
  assert.equal(pairDel.res.json().ok, true);

  // Owner registers, lists, and revokes a sync device
  const devCreate = await call('POST', '/api/sync/devices', {
    owner: true,
    body: { label: 'جهاز فرعي', role: 'cashier' },
  });
  assert.equal(devCreate.res.statusCode, 201);
  const devId = devCreate.res.json().device.id;

  const devList = await call('GET', '/api/sync/devices', { owner: true });
  assert.equal(devList.res.statusCode, 200);
  assert.equal(devList.res.json().devices.length, 1);

  const statusRes = await call('GET', '/api/sync/status', { owner: false, perms: ['sell'] });
  assert.equal(statusRes.res.statusCode, 200);
  assert.equal(statusRes.res.json().ok, true);
  assert.equal(statusRes.res.json().devices, 1);
  assert.equal(statusRes.res.json().pairedDevices, 1);

  const pullRes = await call('GET', '/api/sync/pull?after=0&limit=50', { owner: false, perms: ['sell'] });
  assert.equal(pullRes.res.statusCode, 200);
  assert.deepEqual(pullRes.res.json().events, []);

  const devRevoke = await call('DELETE', `/api/sync/devices/${devId}`, { owner: true });
  assert.equal(devRevoke.res.statusCode, 200);
  assert.equal(devRevoke.res.json().device.revoked, true);

  // Reports permission allows branches summary
  const branchesOk = await call('GET', '/api/branches/summary', { owner: false, perms: ['reports'] });
  assert.equal(branchesOk.res.statusCode, 200);
  assert.ok(branchesOk.res.json());
  assert.ok(getSaves() >= 4);
});

test('routes-admin-backups enforces owner gate, verifies snapshots, and blocks tampered/invalid restores', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-admin-backups-test-'));
  const backupDir = path.join(dir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  try {
    let flushed = 0;
    const data = {
      admin: { user: 'owner', hash: 'scrypt:dummy' },
      meta: { secret: 'test-secret', createdAt: '2026-01-01T00:00:00.000Z' },
      settings: { businessName: 'دكان اختبار', hookKey: 'hk-1' },
      products: [{ id: 'p1', name: 'شاي', price: 25, stock: 10 }],
      sales: [],
      users: [],
      sessions: [],
    };
    const writeBackup = (origin) => writeSnapshot(backupDir, data, origin);
    const listBackups = () => listSnapshots(backupDir);
    const handler = createAdminBackupHandlers({
      data,
      dataDir: dir,
      store: { kind: 'json', checkpoint() {} },
      flush: () => {
        flushed += 1;
      },
      today: () => '2027-01-01',
      books: { ensure() {} },
      writeBackup,
      backupDirPath: () => backupDir,
      listBackups,
    });

    const call = async (method, urlPath, { owner = true, body = null } = {}) => {
      const req = makeReq(method, urlPath, { body, actor: owner ? 'owner' : 'staff' });
      const res = makeRes();
      const ownerOnly = () => {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner only' }));
      };
      const out = await handler(req, res, urlPath, method, owner, ownerOnly);
      return { out, res };
    };

    // Unmatched route
    assert.equal((await call('GET', '/api/other')).out, false);

    // Non-owner blocked on backup routes
    for (const [m, p] of [
      ['GET', '/api/backup'],
      ['GET', '/api/backups'],
      ['POST', '/api/backups'],
      ['POST', '/api/restore'],
    ]) {
      assert.equal((await call(m, p, { owner: false, body: {} })).res.statusCode, 403);
    }

    // Owner creates, lists, downloads, and verifies backup
    const created = await call('POST', '/api/backups');
    assert.equal(created.res.statusCode, 201);
    const file = created.res.json().file;
    assert.ok(file);

    const listed = await call('GET', '/api/backups');
    assert.equal(listed.res.statusCode, 200);
    assert.ok(listed.res.json().backups.some((b) => b.file === file));

    const dl = await call('GET', `/api/backups/${encodeURIComponent(file)}`);
    assert.equal(dl.res.statusCode, 200);
    assert.equal(JSON.parse(String(dl.res.body)).products.length, 1);

    const verified = await call('POST', `/api/backups/${encodeURIComponent(file)}/verify`);
    assert.equal(verified.res.statusCode, 200);
    assert.equal(verified.res.json().ok, true);
    assert.equal(verified.res.json().products, 1);

    // Path traversal rejected
    const trav = await call('POST', '/api/backups/..%2F..%2Fetc%2Fpasswd/verify');
    assert.ok([400, 404].includes(trav.res.statusCode));

    // Invalid restore payload rejected with 400
    const badRestore = await call('POST', '/api/restore', { body: { data: { nope: true } } });
    assert.equal(badRestore.res.statusCode, 400);

    // Tampered snapshot rejected on verify & restore
    const snapPath = path.join(backupDir, file);
    const tamperedJson = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    tamperedJson.products.push({ id: 'evil', name: 'Injected', price: 0, stock: 999 });
    fs.writeFileSync(snapPath, JSON.stringify(tamperedJson));

    const badVerify = await call('POST', `/api/backups/${encodeURIComponent(file)}/verify`);
    assert.equal(badVerify.res.json().ok, false);
    assert.equal(badVerify.res.json().tampered, true);

    const badSnapRestore = await call('POST', '/api/restore', { body: { file } });
    assert.equal(badSnapRestore.res.json().tampered, true);
    assert.ok(flushed >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('split hq-store and books modules preserve public exports and basic operations', () => {
  assert.ok(OFFLINE_AFTER_MS > 0 && STALE_AFTER_MS > OFFLINE_AFTER_MS && GRACE_DAYS_DEFAULT === 7);
  assert.ok(CODES.CASH === '1010' && Array.isArray(CHART) && CHART.length >= 20);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-split-exports-'));
  try {
    const hq = createHqStore(dir);
    try {
      const lic = hq.recordLicense({ shopName: 'محل اختبار', plan: 'pro', days: 30 });
      assert.equal(lic.ok, true);
      assert.equal(hq.listLicenses().length, 1);
      assert.equal(hq.revokeLicense(lic.license.id).status, 'revoked');
      const bc = hq.createBroadcast({ title: 'تنبيه', message: 'تحديث جديد', severity: 'info' });
      assert.equal(bc.ok, true);
      assert.equal(hq.listBroadcasts().length, 1);
      assert.ok(hq.listAudit().length >= 3);
    } finally {
      hq.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(typeof createBooks, 'function');
});
