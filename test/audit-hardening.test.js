import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { getInventorySummary, createStockTransfer } from '../src/erp-inventory.js';
import { getWarehouseStock } from '../src/warehouses.js';
const MAX_BODY = 12 * 1024 * 1024;

async function startTestApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-audit-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  const close = async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const setupRes = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ businessName: 'محل التدقيق', password: 'StrongPassword123!' }),
  });
  assert.equal(setupRes.status, 200);
  const ownerCookie = (setupRes.headers.get('set-cookie') || '').split(';')[0];
  return { app, port, base, ownerCookie, close };
}

function sendRawOversized(port, urlPath, cookie, byteSize) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          'content-length': String(byteSize),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      }
    );
    req.on('error', (err) => {
      // Server calls req.destroy() after rejecting with 413; treat socket reset cleanly only if no response arrived.
      if (err.code === 'ECONNRESET' || err.code === 'EPIPE') resolve('destroyed');
      else reject(err);
    });
    const prefix = Buffer.from('{"pad":"');
    req.write(prefix);
    const chunk = Buffer.alloc(65536, 97);
    let sent = prefix.length;
    const pump = () => {
      while (!req.destroyed && sent + chunk.length < byteSize - 2) {
        const ok = req.write(chunk);
        sent += chunk.length;
        if (!ok) {
          req.once('drain', pump);
          return;
        }
      }
      if (!req.destroyed) req.end(Buffer.from('"}'));
    };
    pump();
  });
}

test('audit: cashier can read /api/warehouses while /api/erp/warehouses stays owner-only', async () => {
  const { base, ownerCookie, close } = await startTestApp();
  try {
    const addUser = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({ name: 'كاشير1', role: 'cashier', pin: '4321' }),
    });
    assert.equal(addUser.status, 201);

    const loginRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'كاشير1', password: '4321' }),
    });
    assert.equal(loginRes.status, 200);
    const cashierCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];

    const whPublic = await fetch(`${base}/api/warehouses`, { headers: { cookie: cashierCookie } });
    assert.equal(whPublic.status, 200);
    const whData = await whPublic.json();
    assert.ok(Array.isArray(whData.warehouses) && whData.warehouses.length >= 1);

    const whErp = await fetch(`${base}/api/erp/warehouses`, { headers: { cookie: cashierCookie } });
    assert.equal(whErp.status, 403);
  } finally {
    await close();
  }
});

test('audit: erp-inventory summary and transfer use canonical product.stocks schema', () => {
  const data = {
    warehouses: [
      { id: 'wh-a', name: 'رئيسي', active: true },
      { id: 'wh-b', name: 'فرع 2', active: true },
    ],
    products: [{ id: 'p1', name: 'شاي', sku: 'T-1', stock: 12, stocks: { 'wh-a': 10, 'wh-b': 2 } }],
  };
  const tr = createStockTransfer(data, {
    fromWarehouseId: 'wh-a',
    toWarehouseId: 'wh-b',
    productId: 'p1',
    qty: 4,
  });
  assert.ok(tr.id);
  assert.equal(getWarehouseStock(data.products[0], 'wh-a'), 6);
  assert.equal(getWarehouseStock(data.products[0], 'wh-b'), 6);
  const summary = getInventorySummary(data);
  const row = summary.items.find((x) => x.id === 'p1');
  assert.deepEqual(row.stocks, { 'wh-a': 6, 'wh-b': 6 });
  assert.equal(row.warehouseStock, undefined);
});

test('audit: oversized ERP and restaurant request bodies are rejected with 413', async () => {
  const { port, ownerCookie, close } = await startTestApp();
  try {
    const bigErp = MAX_BODY + 131072;
    const statusErp = await sendRawOversized(port, '/api/erp/stock-transfers', ownerCookie, bigErp);
    assert.ok(statusErp === 413 || statusErp === 'destroyed', `expected 413 or destroyed, got ${statusErp}`);

    const bigRest = 1024 * 1024 + 131072;
    const statusRest = await sendRawOversized(port, '/api/erp/restaurant/orders', ownerCookie, bigRest);
    assert.ok(statusRest === 413 || statusRest === 'destroyed', `expected 413 or destroyed, got ${statusRest}`);
  } finally {
    await close();
  }
});

test('audit: POS and commerce frontend never call owner-only /api/erp/warehouses', () => {
  for (const rel of ['public/pos-ui.js', 'public/pages-commerce-cloud.js']) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.doesNotMatch(src, /\/api\/erp\/warehouses/);
    assert.match(src, /\/api\/warehouses/);
  }
});
