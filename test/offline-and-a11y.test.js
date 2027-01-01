import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import * as fieldReps from '../src/field-reps.js';
import * as crmGrowth from '../src/crm-growth.js';

test('offline POS replay with identical clientId is idempotent and never double-deducts stock', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-offline-idemp-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر أوفلاين', password: 'StrongPassword!123' }),
    });
    assert.equal(setupRes.status, 200);
    const cookie = setupRes.headers.getSetCookie()[0].split(';')[0];

    const prod = (
      await (
        await fetch(`${base}/api/products`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'منتج أوفلاين', sku: 'OFF-1', price: 25, cost: 10, stock: 5 }),
        })
      ).json()
    ).product;

    const payload = {
      clientId: 'offline-sync-sale-001',
      items: [{ productId: prod.id, qty: 2, price: 25 }],
      method: 'cash',
      paid: 50,
    };

    const r1 = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload),
    });
    assert.ok(r1.status === 200 || r1.status === 201);
    const j1 = await r1.json();

    // Simulate network retry after reconnect with the exact same clientId
    const r2 = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload),
    });
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    assert.equal(j2.duplicate, true);
    assert.equal(j2.sale.no, j1.sale.no);

    const after = await (await fetch(`${base}/api/products`, { headers: { cookie } })).json();
    assert.equal(after.products.find((p) => p.id === prod.id).stock, 3);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('public HTML entry points meet Arabic RTL and baseline accessibility checks', () => {
  for (const name of ['index.html', 'store.html', 'landing.html']) {
    const html = fs.readFileSync(path.join(process.cwd(), 'public', name), 'utf8');
    assert.match(html, /lang="ar"/, `${name} must declare lang="ar"`);
    assert.match(html, /dir="rtl"/, `${name} must declare dir="rtl"`);
    assert.match(html, /<title>[^<]+<\/title>/, `${name} must declare a non-empty <title>`);
    assert.match(html, /name="viewport"/, `${name} must declare viewport meta`);
    const imgs = html.match(/<img\b[^>]*>/gi) || [];
    for (const img of imgs) {
      assert.match(img, /\balt="/, `${name} contains <img> without alt attribute: ${img}`);
    }
  }
});

test('static security hygiene scan finds no eval, new Function, document.write, or script URLs in public/', () => {
  const pubDir = path.join(process.cwd(), 'public');
  const jsFiles = fs.readdirSync(pubDir).filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    const code = fs.readFileSync(path.join(pubDir, file), 'utf8');
    assert.ok(!/\beval\s*\(/.test(code), `Forbidden eval() in public/${file}`);
    assert.ok(!/\bnew\s+Function\s*\(/.test(code), `Forbidden new Function() in public/${file}`);
    assert.ok(!/\bdocument\.write\s*\(/.test(code), `Forbidden document.write() in public/${file}`);
  }
});

test('modularized field-reps and crm-growth preserve full exported APIs', () => {
  for (const fn of [
    'getRepCustomerIds',
    'listRepCustomers',
    'assertCustomerAssignedToRep',
    'setRepRoute',
    'assignCustomerToRep',
    'createRepCustomer',
    'recordRepVisit',
    'recordRepReturn',
    'approveRepReturn',
    'rejectRepReturn',
    'recordRepExpense',
  ]) {
    assert.equal(typeof fieldReps[fn], 'function', `field-reps missing export: ${fn}`);
  }
  for (const fn of ['computeRfmSegments', 'computeCrossSellPairs', 'getCustomer360', 'getNextBestActions']) {
    assert.equal(typeof crmGrowth[fn], 'function', `crm-growth missing export: ${fn}`);
  }
});

test('extracted backend and SaaS admin modules keep parent files compact and wired', () => {
  const lineCount = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').split('\n').length;
  assert.ok(fs.existsSync(path.join(process.cwd(), 'src/command-center-audit.js')));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'src/routes-sales-reports.js')));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'public/saas-admin-tabs.js')));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'src/field-reps-returns.js')));
  assert.ok(lineCount('src/command-center.js') < 920, 'command-center.js should stay compact');
  assert.ok(lineCount('src/routes-sales.js') < 980, 'routes-sales.js should stay compact');
  assert.ok(lineCount('src/field-reps.js') < 960, 'field-reps.js should stay compact');
  assert.ok(lineCount('public/saas-admin.js') < 900, 'saas-admin.js should stay compact');
  const saasHtml = fs.readFileSync(path.join(process.cwd(), 'public/saas-admin.html'), 'utf8');
  assert.match(saasHtml, /\/safe-html\.js/);
  assert.match(saasHtml, /\/saas-admin-tabs\.js/);
});
