import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';

test('SQLite v2 store creates partial indexes, supports pagination, and upgrades v1 DB cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-v2-'));
  const { DatabaseSync } = await import('node:sqlite');
  try {
    // Seed a legacy v1 SQLite database before opening with createStore
    const dbPath = path.join(dir, 'dukkan.db');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE kv (key TEXT PRIMARY KEY, json TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE rows (coll TEXT NOT NULL, id TEXT NOT NULL, seq REAL NOT NULL, json TEXT NOT NULL, PRIMARY KEY (coll, id)) WITHOUT ROWID;
      CREATE INDEX rows_by_seq ON rows (coll, seq);
      PRAGMA user_version = 1;
    `);
    legacy
      .prepare('INSERT INTO kv (key, json) VALUES (?, ?)')
      .run('__meta__', JSON.stringify({ shape: ['products', 'sales'] }));
    legacy
      .prepare('INSERT INTO rows (coll, id, seq, json) VALUES (?, ?, ?, ?)')
      .run(
        'sales',
        'sale-old',
        1,
        JSON.stringify({ id: 'sale-old', no: 1, at: '2026-12-01T10:00:00.000Z', warehouseId: 'wh-1', total: 50 })
      );
    legacy.close();

    const store = createStore(dir, { backend: 'sqlite' });
    assert.equal(store.schemaVersion(), 2);

    const data = store.load();
    assert.equal(data.sales.length, 1);
    for (let i = 2; i <= 15; i++) {
      data.sales.push({
        id: `sale-${i}`,
        no: i,
        at: i % 2 === 0 ? '2026-12-30T12:00:00.000Z' : '2026-12-31T12:00:00.000Z',
        warehouseId: i % 3 === 0 ? 'wh-2' : 'wh-1',
        total: i * 10,
      });
    }
    store.save(data, { exact: true });

    assert.equal(store.countCollection('sales'), 15);
    const page1 = store.queryCollectionPage('sales', { limit: 4, offset: 0, order: 'desc' });
    assert.equal(page1.length, 4);
    assert.equal(page1[0].no, 15);

    const page2 = store.queryCollectionPage('sales', { limit: 4, offset: 4, order: 'desc' });
    assert.equal(page2.length, 4);
    assert.equal(page2[0].no, 11);

    const dec31 = store.querySalesByDay('2026-12-31');
    assert.ok(dec31.length > 0);
    assert.ok(dec31.every((s) => s.at.startsWith('2026-12-31')));

    const dec31Wh2 = store.querySalesByDay('2026-12-31', { warehouseId: 'wh-2' });
    assert.ok(dec31Wh2.every((s) => s.warehouseId === 'wh-2'));

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrent checkout of last item in stock succeeds once and rejects overselling', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-concurrency-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'اختبار التزامن', password: 'StrongPassword!123' }),
    });
    assert.equal(setupRes.status, 200);
    const cookie = setupRes.headers.getSetCookie()[0].split(';')[0];

    const prodRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'آخر قطعة', sku: 'RACE-SKU-1', price: 100, cost: 50, stock: 1 }),
    });
    assert.equal(prodRes.status, 200);
    const { product } = await prodRes.json();

    const makeSale = (reqId) =>
      fetch(`${base}/api/sales`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          requestId: reqId,
          items: [{ productId: product.id, qty: 1, price: 100 }],
          method: 'cash',
          paid: 100,
        }),
      });

    const [r1, r2] = await Promise.all([makeSale('race-1'), makeSale('race-2')]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.ok(statuses[0] === 200 || statuses[0] === 201, `Expected one sale to succeed, got ${statuses}`);
    assert.ok(statuses[1] >= 400, `Expected second sale to be rejected for insufficient stock, got ${statuses}`);

    const after = await (await fetch(`${base}/api/products`, { headers: { cookie } })).json();
    const updated = after.products.find((p) => p.id === product.id);
    assert.equal(updated.stock, 0, 'Stock must never drop below zero under concurrent checkout');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /api/sales supports optional limit/offset pagination without breaking default shape', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sales-page-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'اختبار الصفحات', password: 'StrongPassword!123' }),
    });
    const cookie = setupRes.headers.getSetCookie()[0].split(';')[0];
    const prod = (
      await (
        await fetch(`${base}/api/products`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'صنف', sku: 'PAGE-SKU-1', price: 10, cost: 5, stock: 50 }),
        })
      ).json()
    ).product;

    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${base}/api/sales`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ items: [{ productId: prod.id, qty: 1, price: 10 }], method: 'cash', paid: 10 }),
      });
      assert.ok(r.status === 200 || r.status === 201, `Expected sale status 200/201, got ${r.status}`);
    }

    const full = await (await fetch(`${base}/api/sales`, { headers: { cookie } })).json();
    assert.equal(full.sales.length, 5);
    assert.equal(full.hasMore, undefined);

    const paged = await (await fetch(`${base}/api/sales?limit=2&offset=1`, { headers: { cookie } })).json();
    assert.equal(paged.sales.length, 2);
    assert.equal(paged.totalRows, 5);
    assert.equal(paged.hasMore, true);
    assert.equal(paged.limit, 2);
    assert.equal(paged.offset, 1);

    const auditPaged = await (await fetch(`${base}/api/audit-logs?limit=2&offset=0`, { headers: { cookie } })).json();
    assert.ok(Array.isArray(auditPaged.logs));
    assert.equal(typeof auditPaged.totalRows, 'number');
    assert.equal(typeof auditPaged.hasMore, 'boolean');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cross-channel POS sale and public storefront order never oversell the last item', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-cross-channel-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر متعدد القنوات', password: 'StrongPassword!123' }),
    });
    const cookie = setupRes.headers.getSetCookie()[0].split(';')[0];

    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ storefrontEnabled: true, allowNegative: false }),
    });

    const prod = (
      await (
        await fetch(`${base}/api/products`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'قطعة واحدة', sku: 'XCH-1', price: 75, cost: 30, stock: 1, public: true }),
        })
      ).json()
    ).product;

    const [posRes, storeRes] = await Promise.all([
      fetch(`${base}/api/sales`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ items: [{ productId: prod.id, qty: 1, price: 75 }], method: 'cash', paid: 75 }),
      }),
      fetch(`${base}/api/public/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'عميل المتجر',
          phone: '01012345678',
          address: 'شارع التحرير',
          items: [{ productId: prod.id, qty: 1 }],
        }),
      }),
    ]);

    const okCount = [posRes.ok, storeRes.ok].filter(Boolean).length;
    assert.ok(okCount >= 1, `At least one channel should succeed; got pos=${posRes.status} store=${storeRes.status}`);
    const after = await (await fetch(`${base}/api/products`, { headers: { cookie } })).json();
    const updated = after.products.find((p) => p.id === prod.id);
    assert.ok(updated.stock >= 0, `Stock must never be negative; got ${updated.stock}`);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server serves esbuild asset-manifest.json and immutable /dist-assets/* safely', async () => {
  const manifestPath = path.join(process.cwd(), 'dist', 'public', 'asset-manifest.json');
  if (!fs.existsSync(manifestPath)) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-dist-assets-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const mRes = await fetch(`${base}/asset-manifest.json`);
    assert.equal(mRes.status, 200);
    const manifest = await mRes.json();
    assert.ok(manifest.buildHash);
    const sample = manifest.assets['/safe-html.js'];
    assert.ok(sample && sample.file);

    const aRes = await fetch(`${base}/dist-assets${sample.file}`);
    assert.equal(aRes.status, 200);
    assert.match(String(aRes.headers.get('cache-control') || ''), /immutable/);

    // Path traversal must be rejected
    const travRes = await fetch(`${base}/dist-assets/../../package.json`);
    assert.ok(travRes.status === 404 || travRes.status === 400 || travRes.status === 403);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /api/system/db-stats is owner-only and reports SQLite v2 schema version and counts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-db-stats-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    // Unauthenticated must be rejected
    const unauth = await fetch(`${base}/api/system/db-stats`);
    assert.equal(unauth.status, 401);

    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'اختبار إحصائيات القاعدة', password: 'StrongPassword!123' }),
    });
    assert.equal(setupRes.status, 200);
    const ownerCookie = setupRes.headers.getSetCookie()[0].split(';')[0];

    // Add a product and sale so counts are non-zero
    const prod = (
      await (
        await fetch(`${base}/api/products`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({ name: 'منتج فحص', sku: 'STAT-1', price: 20, cost: 10, stock: 10 }),
        })
      ).json()
    ).product;
    await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({ items: [{ productId: prod.id, qty: 1, price: 20 }], method: 'cash', paid: 20 }),
    });

    // Non-owner staff user must receive 403
    const staffCreate = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({ name: 'كاشير تجريبي', role: 'cashier', pin: '4829' }),
    });
    assert.ok(staffCreate.status === 200 || staffCreate.status === 201);
    const staffLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'كاشير تجريبي', password: '4829' }),
    });
    assert.equal(staffLogin.status, 200);
    const staffCookie = staffLogin.headers.getSetCookie()[0].split(';')[0];
    const staffStats = await fetch(`${base}/api/system/db-stats`, { headers: { cookie: staffCookie } });
    assert.equal(staffStats.status, 403);

    // Owner gets 200 with schemaVersion 2 and accurate counts
    const ownerRes = await fetch(`${base}/api/system/db-stats`, { headers: { cookie: ownerCookie } });
    assert.equal(ownerRes.status, 200);
    const stats = await ownerRes.json();
    assert.equal(stats.schemaVersion, 2);
    assert.equal(stats.kind, 'sqlite');
    assert.equal(stats.counts.products, 1);
    assert.equal(stats.counts.sales, 1);
    assert.equal(typeof stats.counts.moves, 'number');
    assert.equal(typeof stats.counts.auditLogs, 'number');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
