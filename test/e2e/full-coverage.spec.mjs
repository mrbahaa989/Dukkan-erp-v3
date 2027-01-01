// Comprehensive Playwright E2E coverage for Phase 3:
// - #owner hub
// - #command executive center and all 6 tabs (cfo, branches, winback, accountant, radar, integrity)
// - #pos discount + mixed/split payment checkout
// - #launch onboarding/launch checklist
// - /inbox WhatsApp inbox page
// - XSS regression check across #products, #customers, #pos, and /store
// - Mobile (390x844) horizontal overflow check on #pos and /store in RTL and LTR
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';
const XSS_PAYLOAD = '<img src=x onerror="window.__xss=1">';
const SEED_BARCODE = '6227770000111';
const SEED_NAME = 'صنف اختبار شامل E2E';

async function ensureSetupAndOwnerSession(request) {
  const sessionRes = await request.get('/api/session');
  const session = await sessionRes.json();
  if (session.needsSetup) {
    const setupRes = await request.post('/api/setup', {
      data: {
        businessName: 'متجر اختبار Playwright',
        businessType: 'supermarket',
        password: OWNER_PASS,
        lang: 'ar',
        ...(process.env.SETUP_TOKEN ? { setupToken: process.env.SETUP_TOKEN } : {}),
      },
    });
    expect(setupRes.ok()).toBeTruthy();
  }
  const loginRes = await request.post('/api/login', {
    data: { username: 'owner', password: OWNER_PASS },
  });
  expect(loginRes.ok()).toBeTruthy();
}

async function ensureOwnerLogin(page, request) {
  await ensureSetupAndOwnerSession(request);
  await page.goto('/');
  const loginForm = page.locator('#f');
  if (await loginForm.isVisible().catch(() => false)) {
    await page.locator('#un').fill('owner');
    await page.locator('#pw').fill(OWNER_PASS);
    await page.locator('#f button[type="submit"]').click();
    await page.locator('a[href="#pos"]').first().waitFor();
  }
}

function attachErrorCollectors(page) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!/favicon|ws:|WebSocket|Failed to load resource: the server responded with a status of 404/i.test(txt)) {
        consoleErrors.push(txt);
      }
    }
  });
  return { pageErrors, consoleErrors };
}

test('owner hub, command center tabs, launch, and inbox render cleanly', async ({ page, request }) => {
  const { pageErrors, consoleErrors } = attachErrorCollectors(page);
  await ensureOwnerLogin(page, request);

  // 1. #owner
  await page.goto('/#owner');
  await page.locator('main h1').first().waitFor();
  const ownerText = await page.locator('main').innerText();
  expect(ownerText).toContain('لوحة المالك');
  expect(ownerText).not.toContain('[object Object]');

  // 2. #command + all 6 tabs
  await page.goto('/#command');
  await page.locator('button[role="tab"][data-ctab="cfo"]').waitFor();
  for (const tab of ['cfo', 'branches', 'winback', 'accountant', 'radar', 'integrity']) {
    const btn = page.locator(`button[role="tab"][data-ctab="${tab}"]`);
    await btn.click();
    await expect(btn).toHaveAttribute('aria-selected', 'true');
    await page.locator('main h1').first().waitFor();
    const text = await page.locator('main').innerText();
    expect(text.trim().length).toBeGreaterThan(20);
    expect(text).not.toContain('[object Object]');
  }

  // 3. #launch
  await page.goto('/#launch');
  await page.locator('main h1').first().waitFor();
  const launchText = await page.locator('main').innerText();
  expect(launchText.trim().length).toBeGreaterThan(20);
  expect(launchText).not.toContain('[object Object]');

  // 4. /inbox
  const inboxRes = await page.goto('/inbox');
  expect(inboxRes?.status()).toBe(200);
  await page.locator('h1').first().waitFor();
  const inboxText = await page.locator('main').innerText();
  expect(inboxText.trim().length).toBeGreaterThan(10);
  expect(inboxText).not.toContain('[object Object]');

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('POS supports discount and mixed split-payment checkout', async ({ page, request }) => {
  const { pageErrors, consoleErrors } = attachErrorCollectors(page);
  await ensureOwnerLogin(page, request);

  // Seed deterministic product for POS checkout
  const listRes = await request.get('/api/products?q=' + encodeURIComponent(SEED_NAME));
  const listJson = await listRes.json();
  let product = (listJson.products || []).find((p) => p.barcode === SEED_BARCODE);
  if (!product) {
    const createRes = await request.post('/api/products', {
      data: {
        name: SEED_NAME,
        sku: 'PW-FULL-1',
        barcode: SEED_BARCODE,
        price: 100,
        cost: 60,
        stock: 50,
        public: true,
      },
    });
    expect(createRes.ok()).toBeTruthy();
    product = (await createRes.json()).product;
  }

  await page.goto('/#pos');
  await page.locator('#sc').waitFor();
  await page.locator('#sc').fill(SEED_NAME);
  const tile = page.locator(`#tiles [data-p="${product.id}"]`);
  await expect(tile).toBeVisible();
  await tile.click();

  // Apply discount
  const discInput = page.locator('#ds');
  await discInput.fill('10');
  await discInput.press('Enter');
  await expect(discInput).toHaveValue('10');

  // Switch to mixed/split payment
  await page.locator('[data-m="mixed"]').click();
  const cashInput = page.locator('[data-sp="cash"]');
  const cardInput = page.locator('[data-sp="card"]');
  await expect(cashInput).toBeVisible();

  const total = Number(await cashInput.inputValue());
  expect(total).toBeGreaterThan(0);
  const cashPart = Math.round((total / 2) * 100) / 100;
  const cardPart = Math.round((total - cashPart) * 100) / 100;

  await cashInput.fill(String(cashPart));
  await cardInput.fill(String(cardPart));
  await expect(page.locator('#sp-rem')).toContainText('مكتمل');

  // Submit mixed checkout
  const payBtn = page.locator('#pay');
  await expect(payBtn).toBeEnabled();
  await payBtn.click();
  await expect(payBtn).toBeDisabled();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('XSS payloads never execute in #products, #customers, #pos, or /store', async ({ page, request }) => {
  const { pageErrors, consoleErrors } = attachErrorCollectors(page);
  await ensureOwnerLogin(page, request);

  const xssProdName = `XSS منتج ${XSS_PAYLOAD}`;
  const xssCustName = `XSS عميل ${XSS_PAYLOAD}`;

  // Seed XSS-bearing product (idempotent by sku)
  const pRes = await request.get('/api/products?q=PW-XSS-1');
  const pJson = await pRes.json();
  if (!(pJson.products || []).some((p) => p.sku === 'PW-XSS-1')) {
    const cr = await request.post('/api/products', {
      data: {
        name: xssProdName,
        sku: 'PW-XSS-1',
        barcode: '6229990000333',
        price: 25,
        cost: 10,
        stock: 50,
        public: true,
      },
    });
    expect(cr.ok()).toBeTruthy();
  }

  // Seed XSS-bearing customer (idempotent by phone)
  const cRes = await request.get('/api/erp/parties?type=customer');
  if (cRes.ok()) {
    const cJson = await cRes.json();
    if (!(cJson.parties || []).some((c) => c.phone === '01000009999')) {
      const pc = await request.post('/api/erp/parties', {
        data: { name: xssCustName, type: 'customer', phone: '01000009999', creditLimit: 100 },
      });
      expect(pc.ok()).toBeTruthy();
    }
  }

  // Check #products
  await page.goto('/#products');
  await page.locator('table').waitFor();
  expect(await page.evaluate(() => Boolean(window.__xss))).toBe(false);

  // Check #customers
  await page.goto('/#customers');
  await page.locator('main h1').first().waitFor();
  expect(await page.evaluate(() => Boolean(window.__xss))).toBe(false);

  // Check #pos search with payload
  await page.goto('/#pos');
  await page.locator('#sc').waitFor();
  await page.locator('#sc').fill(XSS_PAYLOAD);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => Boolean(window.__xss))).toBe(false);

  // Check /store
  await page.goto('/store');
  await page.locator('#q').waitFor();
  await page.locator('#q').fill('XSS');
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => Boolean(window.__xss))).toBe(false);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('mobile viewport (390x844) has no horizontal overflow on #pos and /store in RTL and LTR', async ({
  page,
  request,
}) => {
  const { pageErrors, consoleErrors } = attachErrorCollectors(page);
  await ensureOwnerLogin(page, request);
  await page.setViewportSize({ width: 390, height: 844 });

  for (const dir of ['rtl', 'ltr']) {
    for (const url of ['/#pos', '/store']) {
      await page.goto(url);
      if (url === '/#pos') await page.locator('#sc').waitFor();
      else await page.locator('#q').waitFor();

      await page.evaluate((d) => {
        document.documentElement.setAttribute('dir', d);
      }, dir);
      await page.waitForTimeout(150);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        overflow.scrollWidth,
        `Horizontal overflow on ${url} (${dir}): ${overflow.scrollWidth} > ${overflow.innerWidth}`
      ).toBeLessThanOrEqual(overflow.innerWidth + 2);
    }
  }

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
