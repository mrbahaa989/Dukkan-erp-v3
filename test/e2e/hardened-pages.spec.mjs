// E2E smoke & safeHtml rendering checks for hardened owner screens:
// #purchases, #accounting (journal, trial, bs, vat, coa), #reps, #eta, and #hardware.
// Also verifies zero pageerror / unexpected console.error and zero [object Object] leaks.
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';

async function ensureOwnerLogin(page, request) {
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
      if (!/favicon|ws:|WebSocket/i.test(txt)) consoleErrors.push(txt);
    }
  });
  return { pageErrors, consoleErrors };
}

test('hardened screens render cleanly without JS errors or [object Object]', async ({ page, request }) => {
  const { pageErrors, consoleErrors } = attachErrorCollectors(page);
  await ensureOwnerLogin(page, request);

  // 1. Purchases
  await page.goto('/#purchases');
  await page.locator('main h1').first().waitFor();
  const purText = await page.locator('main').innerText();
  expect(purText).toContain('فواتير الشراء');
  expect(purText).not.toContain('[object Object]');

  // 2. Accounting + tabs (journal, trial, bs, vat, coa)
  await page.goto('/#accounting');
  await page.locator('#acc').waitFor();
  for (const tab of ['journal', 'trial', 'bs', 'vat', 'coa']) {
    const btn = page.locator(`[data-tab="${tab}"]`);
    await btn.click();
    await page.waitForSelector('#acc');
    await expect(btn).toHaveAttribute('aria-selected', 'true');
    // Wait until loading placeholder clears
    await expect(page.locator('#acc')).not.toHaveText('جاري التحميل…');
    const accText = await page.locator('#acc').innerText();
    expect(accText.trim().length).toBeGreaterThan(5);
    expect(accText).not.toContain('[object Object]');
  }

  // 3. Field Reps dashboard
  await page.goto('/#reps');
  await page.locator('#repsTabBody').waitFor();
  const repsText = await page.locator('main').innerText();
  expect(repsText).toContain('المناديب');
  expect(repsText).not.toContain('[object Object]');

  // 4. ETA e-Invoice / e-Receipt hub
  await page.goto('/#eta');
  await page.locator('main h1').first().waitFor();
  const etaText = await page.locator('main').innerText();
  expect(etaText.trim().length).toBeGreaterThan(20);
  expect(etaText).not.toContain('[object Object]');

  // 5. Hardware Test Studio + scale barcode parser
  await page.goto('/#hardware');
  await page.locator('#hw-scale-code').waitFor();
  await page.locator('#hw-scale-code').fill('2000105012508');
  await page.locator('#hw-parse-btn').click();
  await expect(page.locator('#hw-parse-out')).toContainText('تم فك باركود الميزان بنجاح');
  const hwText = await page.locator('main').innerText();
  expect(hwText).not.toContain('[object Object]');

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
