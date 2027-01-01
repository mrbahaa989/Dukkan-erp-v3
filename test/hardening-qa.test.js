import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { getVaultKeyStatus, encryptSecret, decryptSecret } from '../src/secrets-vault.js';
import { checkIntegrationsReadiness } from '../src/integrations-readiness.js';

test('bundled dist/public assets cut script requests, carry immutable cache + gzip, and match SW shell', async () => {
  const manifestPath = path.resolve('dist/public/asset-manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'Run npm run build before running hardening QA tests');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.ok(manifest.scriptCountBefore >= 30, 'Expected raw index.html to have 30+ scripts');
  assert.ok(manifest.scriptCountAfter <= 8, `Expected bundled scripts <= 8, got ${manifest.scriptCountAfter}`);
  assert.equal(manifest.budgetsOk, true, 'All JS/CSS bundles should stay within configured gzip budgets');

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-bundle-qa-'));
  const app = createApp({ dataDir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /no-cache/);
    const html = await res.text();
    const scripts = [...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(scripts.length, manifest.scriptCountAfter);
    assert.ok(!scripts.some((s) => /\?v=\d+/.test(s)), 'Bundled index.html should not use manual ?v= query strings');

    for (const bundle of manifest.bundles) {
      const bRes = await fetch(`${base}${bundle.url}`, { headers: { 'accept-encoding': 'gzip' } });
      assert.equal(bRes.status, 200, `Bundle ${bundle.url} must return 200`);
      assert.match(bRes.headers.get('cache-control') || '', /immutable/, `Bundle ${bundle.url} must be immutable`);
      const body = await bRes.text();
      assert.ok(body.length > 0, `Bundle ${bundle.url} must not be empty`);
    }

    const swRes = await fetch(`${base}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.match(swRes.headers.get('cache-control') || '', /no-cache/);
    const swText = await swRes.text();
    assert.ok(swText.includes(manifest.swCacheName), 'SW cache name must match build manifest');
    const shell = swText
      .match(/const APP_SHELL = \[([\s\S]*?)\];/)[1]
      .match(/'([^']+)'/g)
      .map((x) => x.slice(1, -1));
    for (const file of shell) {
      const r = await fetch(`${base}${file}`);
      assert.equal(r.status, 200, `Bundled SW APP_SHELL entry ${file} must return 200`);
    }

    // Verify package.json & desktop/package.json share unified v2.1.0 version.
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
    const desktopPkg = JSON.parse(fs.readFileSync(path.resolve('desktop/package.json'), 'utf8'));
    assert.equal(pkg.version, '2.1.0');
    assert.equal(desktopPkg.version, '2.1.0');
    assert.equal(manifest.version, '2.1.0');
    assert.ok(manifest.swCacheName.startsWith('dukkan-shell-v2.1.0-'));

    // Verify all standalone HTML pages serve hashed /dist-assets/ with zero 404s.
    const standaloneRoutes = [
      '/landing',
      '/store',
      '/portal',
      '/track',
      '/receipt',
      '/loyalty',
      '/guide',
      '/handover-kit',
      '/inbox',
      '/privacy',
      '/terms',
      '/refund',
    ];
    for (const route of standaloneRoutes) {
      const pageRes = await fetch(`${base}${route}`);
      assert.equal(pageRes.status, 200, `Standalone route ${route} must return 200`);
      const pageHtml = await pageRes.text();
      const refs = [
        ...[...pageHtml.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1]),
        ...[...pageHtml.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]),
      ].filter((u) => !/^https?:\/\//.test(u));
      assert.ok(
        refs.some((u) => u.startsWith('/dist-assets/')),
        `${route} must load hashed /dist-assets/`
      );
      for (const ref of refs) {
        const assetUrl = ref.startsWith('/') ? ref : `/${ref}`;
        const aRes = await fetch(`${base}${assetUrl}`);
        assert.equal(aRes.status, 200, `Asset ${assetUrl} on ${route} must return 200`);
        if (assetUrl.startsWith('/dist-assets/')) {
          assert.match(aRes.headers.get('cache-control') || '', /immutable/, `${assetUrl} must be immutable`);
        }
      }
    }
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('secrets-vault reports key posture cleanly and enforces REQUIRE_EXTERNAL_VAULT_KEY=true', () => {
  const uninit = getVaultKeyStatus({}, {});
  assert.equal(uninit.external, false);
  assert.equal(uninit.mode, 'uninitialized');
  assert.equal(uninit.status, 'warning');

  const localData = { meta: { vaultKey: 'a'.repeat(64) } };
  const local = getVaultKeyStatus(localData, {});
  assert.equal(local.mode, 'local_db_generated');
  assert.equal(local.external, false);

  const extKey = 'k'.repeat(48);
  const ext = getVaultKeyStatus(localData, { DUKKAN_VAULT_KEY: extKey });
  assert.equal(ext.mode, 'external_env');
  assert.equal(ext.external, true);
  assert.equal(ext.strong, true);
  assert.equal(ext.status, 'ready');
  assert.ok(!JSON.stringify(ext).includes(extKey), 'getVaultKeyStatus must never echo the key');

  const weak = getVaultKeyStatus(localData, { DUKKAN_VAULT_KEY: 'short-key' });
  assert.equal(weak.status, 'partial');
  assert.equal(weak.strong, false);

  assert.throws(() => encryptSecret('eta-secret', {}, { REQUIRE_EXTERNAL_VAULT_KEY: 'true' }), /DUKKAN_VAULT_KEY/);
  const ct = encryptSecret('eta-secret', {}, { DUKKAN_VAULT_KEY: extKey, REQUIRE_EXTERNAL_VAULT_KEY: 'true' });
  assert.equal(decryptSecret(ct, {}, { DUKKAN_VAULT_KEY: extKey, REQUIRE_EXTERNAL_VAULT_KEY: 'true' }), 'eta-secret');

  const readiness = checkIntegrationsReadiness({ DUKKAN_VAULT_KEY: extKey });
  assert.equal(readiness.totalCount, 9);
  assert.equal(readiness.vault.status, 'ready');
});

test('frontend scripts avoid dangerous dynamic execution sinks and guard dynamic URLs', () => {
  const pubDir = path.resolve('public');
  const jsFiles = fs.readdirSync(pubDir).filter((f) => f.endsWith('.js') && f !== 'sw.js');
  for (const file of jsFiles) {
    const src = fs.readFileSync(path.join(pubDir, file), 'utf8');
    assert.doesNotMatch(src, /\beval\s*\(/, `Unsafe eval() found in public/${file}`);
    assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `Unsafe new Function() found in public/${file}`);
    assert.doesNotMatch(src, /document\.write\s*\(/, `Unsafe document.write() found in public/${file}`);
  }

  // Targeted URL-sanitization regression checks across customer/cashier surfaces.
  assert.match(fs.readFileSync(path.join(pubDir, 'store-account.js'), 'utf8'), /window\.safeUrl\(o\.trackingUrl\)/);
  assert.match(fs.readFileSync(path.join(pubDir, 'pos-ui.js'), 'utf8'), /window\.safeUrl\(p\.imageUrl\)/);
  assert.match(fs.readFileSync(path.join(pubDir, 'pos-ui.js'), 'utf8'), /window\.safeUrl\(receiptUrl\)/);
  assert.match(fs.readFileSync(path.join(pubDir, 'pos-ui.js'), 'utf8'), /window\.safeUrl\(wa\)/);
  assert.match(fs.readFileSync(path.join(pubDir, 'receipt.js'), 'utf8'), /data:image/);
  assert.match(fs.readFileSync(path.join(pubDir, 'track.js'), 'utf8'), /data:image/);
  assert.match(fs.readFileSync(path.join(pubDir, 'portal.js'), 'utf8'), /\^\(https\?:\\\/\\\/\|\\\/\)/);
});

test('cross-origin state-changing requests are rejected with 403', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-csrf-qa-'));
  const app = createApp({ dataDir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil-attacker.example',
      },
      body: JSON.stringify({ name: 'test', price: 10 }),
    });
    assert.equal(res.status, 403);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
