import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lineCount = (rel) => read(rel).split('\n').length;

async function startTempApp(envOverrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-ux-'));
  const app = createApp({ dataDir: dir, env: { ...envOverrides } });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const close = async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, base, close };
}

test('country settings: PUT /api/settings persists Egypt & Gulf markets, rejects invalid codes, and updates /api/basics & /api/public/catalog', async () => {
  const { base, close } = await startTempApp();
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر الخليج', password: 'StrongPassword123!' }),
    });
    assert.equal(setup.status, 200);
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];

    // Default market is EG (+20)
    const b0 = await (await fetch(`${base}/api/basics`, { headers: { cookie } })).json();
    assert.equal(b0.country, 'EG');
    assert.equal(b0.dialCode, '+20');
    assert.equal(b0.taxSystem, 'ETA');

    // Invalid country rejected with 400
    const bad = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ settings: { country: 'XX' } }),
    });
    assert.equal(bad.status, 400);

    // Switch to Saudi Arabia (SA / ZATCA / +966)
    const ok = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        settings: { country: 'SA', currency: 'ر.س', taxRate: 15, timezone: 'Asia/Riyadh' },
      }),
    });
    assert.equal(ok.status, 200);

    const b1 = await (await fetch(`${base}/api/basics`, { headers: { cookie } })).json();
    assert.equal(b1.country, 'SA');
    assert.equal(b1.dialCode, '+966');
    assert.equal(b1.taxSystem, 'ZATCA');
    assert.equal(b1.currency, 'ر.س');

    // Public storefront catalog reflects updated country, dialCode, allowNegative
    const cat = await (await fetch(`${base}/api/public/catalog`)).json();
    assert.equal(cat.country, 'SA');
    assert.equal(cat.dialCode, '+966');
    assert.equal(typeof cat.allowNegative, 'boolean');

    // Switch to UAE (AE / +971) and confirm cache invalidation
    const ae = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ settings: { country: 'AE', currency: 'د.إ', taxRate: 5 } }),
    });
    assert.equal(ae.status, 200);
    const catAe = await (await fetch(`${base}/api/public/catalog`)).json();
    assert.equal(catAe.country, 'AE');
    assert.equal(catAe.dialCode, '+971');
  } finally {
    await close();
  }
});

test('onboarding wizard wraps PUT /api/settings in { settings }, removes dead DK.basics/refreshBasics, and offers Egypt & Gulf presets', () => {
  const src = read('public/onboarding-wizard.js');
  assert.doesNotMatch(src, /DK\.basics\b/, 'onboarding-wizard must use DK.B instead of undefined DK.basics');
  assert.doesNotMatch(src, /DK\.refreshBasics/, 'onboarding-wizard must not call missing DK.refreshBasics');
  assert.match(src, /body:\s*\{\s*settings:\s*\{/, 'PUT /api/settings calls must wrap payload in settings');
  for (const cc of ['EG', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM']) {
    assert.match(src, new RegExp(`\\b${cc}:`), `Missing country preset ${cc}`);
  }
  assert.match(src, /\/api\/commercial\/integrations/);
});

test('modular line budgets and POS/multi-branch/mobile UX invariants hold', () => {
  assert.ok(lineCount('public/app.js') < 400, `public/app.js is ${lineCount('public/app.js')} lines`);
  assert.ok(lineCount('public/pos-ui.js') < 700, `public/pos-ui.js is ${lineCount('public/pos-ui.js')} lines`);
  assert.ok(
    lineCount('public/core-pages.js') < 320,
    `public/core-pages.js is ${lineCount('public/core-pages.js')} lines`
  );

  const pos = read('public/pos-ui.js');
  assert.match(pos, /'transfer'/, 'POS must expose transfer payment method');
  assert.match(pos, /data-whs=/, 'POS must provide per-branch stock viewer button');
  assert.match(pos, /l\.stock = stockOf\(pr\)/, 'POS branch switch must recompute cart line stock');
  assert.match(pos, /stock: stockOf\(pr\)/, 'POS quote/held recall must use stockOf(pr)');

  const fin = read('public/pages-fin.js');
  assert.match(fin, /id="mxBody"/, 'Warehouses view must include cross-branch stock matrix');
  assert.match(fin, /id="mxSearch"/, 'Warehouses matrix must be searchable');
  assert.match(fin, /id="mxLow"/, 'Warehouses matrix must filter low-stock items');

  const rep = read('public/pages-rep-app.js');
  assert.match(rep, /id="repProdList"/, 'Rep app search must update only product grid container');
  assert.match(rep, /setTimeout\(renderProdList/, 'Rep app search must be debounced');
  assert.match(rep, /value="transfer"/, 'Rep app must support transfer payment');
  assert.match(rep, /value="card"/, 'Rep app must support card payment');

  const pages = read('public/pages.js');
  assert.match(pages, /\/api\/branches\/summary/, 'Owner home must load branch summary');
  assert.match(pages, /هامش/, 'Owner home must show profit margin');
});

test('country-aware WhatsApp link helper logic handles Egypt and Gulf numbers', () => {
  const appSrc = read('public/app.js');
  assert.match(appSrc, /B\?\.dialCode/, 'DK.waLink must use B?.dialCode');
  const storeSrc = read('public/store.js');
  assert.match(storeSrc, /state\.catalog\.dialCode/, 'store.js waPhone must use state.catalog.dialCode');
  assert.match(storeSrc, /نفد المخزون/, 'store.js must disable out-of-stock add button');
  const storeHtml = read('public/store.html');
  assert.match(storeHtml, /href="\/loyalty"/, 'store.html must link to loyalty portal');
});
