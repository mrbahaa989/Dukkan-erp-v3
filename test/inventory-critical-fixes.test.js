import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

async function startTestApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-inv-fix-'));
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
    body: JSON.stringify({ businessName: 'محل الاختبار', password: 'StrongPassword123!' }),
  });
  assert.equal(setupRes.status, 200);
  const cookie = (setupRes.headers.get('set-cookie') || '').split(';')[0];
  const hdr = { 'content-type': 'application/json', cookie };
  const api = async (method, urlPath, body) => {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: hdr,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };
  return { app, base, hdr, api, close };
}

test('Bug 1: received stock persists after opening /api/warehouses following a branch transfer', async () => {
  const { api, close } = await startTestApp();
  try {
    const pRes = await api('POST', '/api/products', {
      name: 'سكر أبيض',
      sku: 'SUG-1',
      price: 50,
      cost: 30,
      stock: 10,
    });
    assert.equal(pRes.status, 200);
    const pid = pRes.json.product.id;

    const wh2Res = await api('POST', '/api/warehouses', { name: 'فرع 2', code: 'BR2', type: 'branch' });
    assert.equal(wh2Res.status, 201);
    const wh2Id = wh2Res.json.warehouse.id;

    const whList1 = await api('GET', '/api/warehouses');
    const whMainId = whList1.json.warehouses[0].id;

    // First transfer activates hasTransfers === true in ensureWarehouses
    const tr = await api('POST', '/api/transfers', {
      fromWarehouseId: whMainId,
      toWarehouseId: wh2Id,
      items: [{ productId: pid, qty: 2 }],
    });
    assert.equal(tr.status, 201);
    const rcvTr = await api('POST', `/api/transfers/${tr.json.transfer.id}/receive`, {});
    assert.equal(rcvTr.status, 200);

    // Receive 50 units into stock
    const rcv = await api('POST', '/api/stock/receive', {
      items: [{ productId: pid, qty: 50, cost: 30 }],
      method: 'cash',
    });
    assert.equal(rcv.status, 200);

    const beforeWh = await api('GET', `/api/products/${pid}`);
    assert.equal(beforeWh.json.product.stock, 60);

    // Opening /api/warehouses must NOT erase the 50 received units!
    const whList2 = await api('GET', '/api/warehouses');
    assert.equal(whList2.status, 200);
    const totalWhUnits = whList2.json.warehouses.reduce((s, w) => s + w.totalUnits, 0);
    assert.equal(totalWhUnits, 60);

    const afterWh = await api('GET', `/api/products/${pid}`);
    assert.equal(afterWh.json.product.stock, 60);
    assert.equal(afterWh.json.product.stocks[whMainId], 58);
    assert.equal(afterWh.json.product.stocks[wh2Id], 2);

    // Receiving into a specific branch increments THAT branch's stock
    const rcvBranch = await api('POST', '/api/stock/receive', {
      warehouseId: wh2Id,
      items: [{ productId: pid, qty: 5, cost: 30 }],
      method: 'cash',
    });
    assert.equal(rcvBranch.status, 200);
    await api('GET', '/api/warehouses');
    const afterBranchRcv = await api('GET', `/api/products/${pid}`);
    assert.equal(afterBranchRcv.json.product.stock, 65);
    assert.equal(afterBranchRcv.json.product.stocks[wh2Id], 7);
  } finally {
    await close();
  }
});

test('Bug 2: sales without warehouseId and branch returns persist after opening /api/warehouses', async () => {
  const { api, close } = await startTestApp();
  try {
    const pRes = await api('POST', '/api/products', {
      name: 'زيت ذرة',
      sku: 'OIL-2',
      price: 100,
      cost: 70,
      stock: 20,
    });
    const pid = pRes.json.product.id;

    const wh2Res = await api('POST', '/api/warehouses', { name: 'فرع المعادي', code: 'MAD', type: 'branch' });
    const wh2Id = wh2Res.json.warehouse.id;
    const whMainId = (await api('GET', '/api/warehouses')).json.warehouses[0].id;

    // Transfer 5 units to branch 2 (main: 15, br2: 5)
    const tr = await api('POST', '/api/transfers', {
      fromWarehouseId: whMainId,
      toWarehouseId: wh2Id,
      items: [{ productId: pid, qty: 5 }],
    });
    assert.equal(tr.status, 201);
    assert.equal((await api('POST', `/api/transfers/${tr.json.transfer.id}/receive`, {})).status, 200);

    // Sale WITHOUT warehouseId (deducts 4 from main -> main: 11, br2: 5, total: 16)
    const sNoWh = await api('POST', '/api/sales', {
      items: [{ productId: pid, qty: 4 }],
      method: 'cash',
      paid: 400,
    });
    assert.equal(sNoWh.status, 200);

    await api('GET', '/api/warehouses');
    let pr = (await api('GET', `/api/products/${pid}`)).json.product;
    assert.equal(pr.stock, 16);
    assert.equal(pr.stocks[whMainId], 11);
    assert.equal(pr.stocks[wh2Id], 5);

    // Sale WITH branch warehouseId (br2: 5 -> 2, total: 13), then refund it (br2: 2 -> 5, total: 16)
    const sBr = await api('POST', '/api/sales', {
      warehouseId: wh2Id,
      items: [{ productId: pid, qty: 3 }],
      method: 'cash',
      paid: 300,
    });
    assert.equal(sBr.status, 200);

    const refRes = await api('POST', `/api/sales/${sBr.json.sale.no}/refund`, { reason: 'مرتجع اختبار' });
    assert.equal(refRes.status, 200);

    await api('GET', '/api/warehouses');
    pr = (await api('GET', `/api/products/${pid}`)).json.product;
    assert.equal(pr.stock, 16);
    assert.equal(pr.stocks[whMainId], 11);
    assert.equal(pr.stocks[wh2Id], 5);
  } finally {
    await close();
  }
});

test('Bug 3: concurrent refund requests on the same credit sale execute only once', async () => {
  const { api, base, hdr, close } = await startTestApp();
  const http = await import('node:http');
  const sendDelayed = (urlPath, payload, delayMs) =>
    new Promise((resolve, reject) => {
      const bodyStr = JSON.stringify(payload);
      const u = new URL(`${base}${urlPath}`);
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method: 'POST',
          headers: {
            ...hdr,
            'content-length': Buffer.byteLength(bodyStr),
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(raw || '{}') }));
        }
      );
      req.on('error', reject);
      req.write(bodyStr.slice(0, 5));
      setTimeout(() => req.end(bodyStr.slice(5)), delayMs);
    });
  try {
    const pRes = await api('POST', '/api/products', {
      name: 'بن تركي',
      sku: 'COF-3',
      price: 100,
      cost: 60,
      stock: 10,
    });
    const pid = pRes.json.product.id;

    const cRes = await api('POST', '/api/books/parties', {
      name: 'عميل آجل',
      type: 'customer',
      phone: '01012345678',
      creditLimit: 5000,
    });
    assert.equal(cRes.status, 201);
    const partyId = cRes.json.party.id;

    const sRes = await api('POST', '/api/sales', {
      items: [{ productId: pid, qty: 2 }],
      method: 'credit',
      partyId,
    });
    assert.equal(sRes.status, 200);
    const saleNo = sRes.json.sale.no;

    // Request 1 enters handler, passes `if (x.refunded)`, and waits in readJson().
    // Request 2 completes while Request 1 is still awaiting readJson(), then Request 1 finishes.
    const p1 = sendDelayed(`/api/sales/${saleNo}/refund`, { reason: 'طلب أول متزامن' }, 40);
    await new Promise((r) => setTimeout(r, 10));
    const p2 = sendDelayed(`/api/sales/${saleNo}/refund`, { reason: 'طلب ثاني متزامن' }, 0);
    const [r1, r2] = await Promise.all([p1, p2]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    const prAfter = (await api('GET', `/api/products/${pid}`)).json.product;
    assert.equal(prAfter.stock, 10);

    const parties = (await api('GET', '/api/parties?type=customer')).json.parties;
    const custAfter = parties.find((p) => p.id === partyId);
    assert.equal(custAfter.balance, 0);
  } finally {
    await close();
  }
});

test('Bug 4: selling from an empty warehouse is blocked when allowNegative is false', async () => {
  const { api, close } = await startTestApp();
  try {
    const pRes = await api('POST', '/api/products', {
      name: 'شاي أخضر',
      sku: 'TEA-4',
      price: 25,
      cost: 15,
      stock: 10,
    });
    const pid = pRes.json.product.id;

    const wh2Res = await api('POST', '/api/warehouses', { name: 'فرع فاضي', code: 'EMPTY', type: 'branch' });
    const wh2Id = wh2Res.json.warehouse.id;

    // Attempt to sell 8 units from empty branch (wh2 has 0, global has 10)
    const saleRes = await api('POST', '/api/sales', {
      warehouseId: wh2Id,
      items: [{ productId: pid, qty: 8 }],
      method: 'cash',
      paid: 200,
    });
    assert.equal(saleRes.status, 400);
    assert.equal(saleRes.json.code, 'stock');

    const prAfter = (await api('GET', `/api/products/${pid}`)).json.product;
    assert.equal(prAfter.stock, 10);
    assert.equal(prAfter.stocks[wh2Id] || 0, 0);

    // Invalid warehouseId must also be rejected instead of falling back to global stock
    const badWh = await api('POST', '/api/sales', {
      warehouseId: 'wh-does-not-exist',
      items: [{ productId: pid, qty: 1 }],
      method: 'cash',
      paid: 25,
    });
    assert.equal(badWh.status, 400);
  } finally {
    await close();
  }
});

test('Bug 5: command center branch transfer reads and updates canonical product.stocks', async () => {
  const { api, close } = await startTestApp();
  try {
    const pRes = await api('POST', '/api/products', {
      name: 'أرز بسمتي',
      sku: 'RIC-5',
      price: 80,
      cost: 50,
      stock: 30,
    });
    const pid = pRes.json.product.id;

    const wh2Res = await api('POST', '/api/warehouses', { name: 'فرع الجيزة', code: 'GIZ', type: 'branch' });
    const wh2Id = wh2Res.json.warehouse.id;
    const whMainId = (await api('GET', '/api/warehouses')).json.warehouses[0].id;

    // Transfer 12 units using Command Center endpoint
    const trRes = await api('POST', '/api/command/branches/transfer', {
      productId: pid,
      fromId: whMainId,
      toId: wh2Id,
      qty: 12,
    });
    assert.equal(trRes.status, 201);

    // Stock must remain consistent after opening /api/warehouses
    await api('GET', '/api/warehouses');
    const pr = (await api('GET', `/api/products/${pid}`)).json.product;
    assert.equal(pr.stock, 30);
    assert.equal(pr.stocks[whMainId], 18);
    assert.equal(pr.stocks[wh2Id], 12);
    assert.equal(pr.warehouseStocks, undefined);
  } finally {
    await close();
  }
});
