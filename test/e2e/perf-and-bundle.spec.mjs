import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

test.describe('Bundled Delivery, Caching & RTL Responsiveness', () => {
  test('loads bundled assets with zero console errors, few scripts, and immutable caching', async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    const scriptResponses = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      const url = res.url();
      if (url.startsWith(BASE) && res.request().resourceType() === 'script') {
        scriptResponses.push({
          url,
          status: res.status(),
          cacheControl: res.headers()['cache-control'] || '',
        });
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });

    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0);
    expect(scriptResponses.length).toBeLessThanOrEqual(8);

    const bundledScripts = scriptResponses.filter((r) => r.url.includes('/dist-assets/'));
    expect(bundledScripts.length).toBeGreaterThanOrEqual(4);
    for (const s of bundledScripts) {
      expect(s.status).toBe(200);
      expect(s.cacheControl).toContain('immutable');
    }

    const dir = await page.evaluate(() => document.documentElement.dir);
    expect(dir).toBe('rtl');
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(desktopOverflow).toBe(true);

    // Verify mobile viewport reflow with no horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(mobileOverflow).toBe(true);
  });

  test('public storefront loads cleanly with zero JS exceptions', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.goto(`${BASE}/store`, { waitUntil: 'networkidle' });
    expect(pageErrors).toHaveLength(0);
    await expect(page.locator('body')).toBeVisible();
  });
});
