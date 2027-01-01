import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import {
  hashInstanceToken,
  hashInstanceTokenAsync,
  verifyInstanceTokenHash,
  verifyInstanceTokenHashAsync,
} from '../src/hq-store-schema.js';
import { createHqStore } from '../src/hq-store.js';
import {
  encryptBackupPayload,
  encryptBackupPayloadAsync,
  decryptBackupPayload,
  decryptBackupPayloadAsync,
} from '../src/secrets-vault.js';
import { ensurePinLookupKey, pinFingerprint } from '../src/auth.js';
import { securityHeaders, PERMISSIONS_POLICY, HSTS_HEADER } from '../src/http.js';
import { resolveFirebaseClientConfig } from '../src/app-static.js';
import { resolveStorageMode, getDualModeCapabilities, createInMemoryLimiterStore } from '../src/db/store-adapter.ts';

test('hq-store-schema: async scrypt token hashing interoperates with sync helpers', async () => {
  const token = 'dkhq_test_token_value_123456';
  const asyncHash = await hashInstanceTokenAsync(token);
  const syncHash = hashInstanceToken(token);

  assert.equal(await verifyInstanceTokenHashAsync(token, asyncHash), true);
  assert.equal(verifyInstanceTokenHash(token, asyncHash), true);
  assert.equal(await verifyInstanceTokenHashAsync(token, syncHash), true);
  assert.equal(await verifyInstanceTokenHashAsync('dkhq_wrong_token', asyncHash), false);
  assert.equal(await verifyInstanceTokenHashAsync('', asyncHash), false);
  assert.equal(await verifyInstanceTokenHashAsync(token, 'invalid'), false);
});

test('hq-store: authenticateInstanceAsync accepts valid token and rejects invalid token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-hq-async-'));
  const hq = createHqStore(dir);
  try {
    const created = hq.createInstance({ businessName: 'Async Shop', storeCode: 'ASYNC-01' });
    assert.equal(created.ok, true);
    const authed = await hq.authenticateInstanceAsync(created.token);
    assert.ok(authed);
    assert.equal(authed.store_code, 'ASYNC-01');
    assert.equal(await hq.authenticateInstanceAsync('dkhq_nope'), null);
    assert.equal(await hq.authenticateInstanceAsync(''), null);
  } finally {
    hq.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('secrets-vault: async encrypted backup interoperates with sync format and guards bad passphrases', async () => {
  const payload = Buffer.from(JSON.stringify({ products: [{ id: 'p1', name: 'شاي' }] }), 'utf8');
  const pass = 'Strong-Pass-2027!';
  const encAsync = await encryptBackupPayloadAsync(payload, pass);
  const encSync = encryptBackupPayload(payload, pass);

  assert.equal((await decryptBackupPayloadAsync(encAsync, pass)).toString('utf8'), payload.toString('utf8'));
  assert.equal(decryptBackupPayload(encAsync, pass).toString('utf8'), payload.toString('utf8'));
  assert.equal((await decryptBackupPayloadAsync(encSync, pass)).toString('utf8'), payload.toString('utf8'));

  await assert.rejects(() => encryptBackupPayloadAsync(payload, 'short'));
  await assert.rejects(() => decryptBackupPayloadAsync(encAsync, 'Wrong-Pass-2027!'));
});

test('auth: keyed HMAC PIN fingerprint is deterministic, per-store isolated, and honors env secret', () => {
  const storeA = { meta: {} };
  const storeB = { meta: {} };
  const keyA = ensurePinLookupKey(storeA, {});
  const keyB = ensurePinLookupKey(storeB, {});

  assert.ok(keyA && keyB && keyA !== keyB);
  assert.equal(pinFingerprint('1234', keyA), pinFingerprint('1234', keyA));
  assert.notEqual(pinFingerprint('1234', keyA), pinFingerprint('5678', keyA));
  assert.notEqual(pinFingerprint('1234', keyA), pinFingerprint('1234', keyB));
  assert.equal(ensurePinLookupKey(storeA, { PIN_LOOKUP_SECRET: 'custom-secret-key' }), 'custom-secret-key');
});

test('http: securityHeaders includes Permissions-Policy and enables HSTS only on standalone HTTPS prod', () => {
  const plainHttpReq = { headers: {}, socket: { encrypted: false } };
  const httpsReq = { headers: { 'x-forwarded-proto': 'https' }, socket: { encrypted: false } };

  const devHeaders = securityHeaders(httpsReq, { NODE_ENV: 'development' });
  assert.equal(devHeaders['permissions-policy'], PERMISSIONS_POLICY);
  assert.equal(devHeaders['strict-transport-security'], undefined);

  const iframeHeaders = securityHeaders(httpsReq, { NODE_ENV: 'production', ALLOW_IFRAME: '1' });
  assert.equal(iframeHeaders['strict-transport-security'], undefined);

  const prodHttpHeaders = securityHeaders(plainHttpReq, { NODE_ENV: 'production' });
  assert.equal(prodHttpHeaders['strict-transport-security'], undefined);

  const prodHttpsHeaders = securityHeaders(httpsReq, { NODE_ENV: 'production' });
  assert.equal(prodHttpsHeaders['strict-transport-security'], HSTS_HEADER);
});

test('app-static: resolveFirebaseClientConfig returns env config only when core keys exist', () => {
  assert.equal(resolveFirebaseClientConfig({}), null);
  assert.equal(resolveFirebaseClientConfig({ FIREBASE_PROJECT_ID: 'demo' }), null);

  const cfg = resolveFirebaseClientConfig({
    FIREBASE_PROJECT_ID: 'dukkan-prod',
    FIREBASE_API_KEY: 'test-public-key',
    FIREBASE_APP_ID: '1:123:web:abc',
  });
  assert.ok(cfg);
  assert.equal(cfg.projectId, 'dukkan-prod');
  assert.equal(cfg.authDomain, 'dukkan-prod.firebaseapp.com');
  assert.equal(cfg.firestoreDatabaseId, '(default)');
});

test('frontend print templates escape dynamic labels/dates and isolate thermal receipt HTML', () => {
  const launchSrc = fs.readFileSync('public/pages-launch.js', 'utf8');
  const finSrc = fs.readFileSync('public/pages-fin.js', 'utf8');
  const posSrc = fs.readFileSync('public/pos-ui.js', 'utf8');

  assert.match(launchSrc, /\$\{esc\(from \|\| 'البداية'\)\}/);
  assert.match(launchSrc, /\$\{esc\(to \|\| 'اليوم'\)\}/);
  assert.match(finSrc, /\$\{esc\(aState\.from \|\| 'البداية'\)\}/);
  assert.match(finSrc, /\$\{esc\(aState\.to \|\| 'اليوم'\)\}/);
  assert.match(posSrc, /Content-Security-Policy/);
});

test('frontend safe-html escapes XSS payloads and blocks dangerous URL schemes', () => {
  const src = fs.readFileSync('public/safe-html.js', 'utf8');
  const sandbox = { window: {}, URL };
  vm.runInNewContext(src, sandbox);
  const safe = sandbox.window.DK_SAFE;
  assert.ok(safe);
  assert.equal(safe.esc('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(safe.safeUrl('javascript:alert(1)'), '#');
  assert.equal(safe.safeUrl('data:text/html,<script>alert(1)</script>'), '#');
  assert.equal(safe.safeUrl('https://example.com/item'), 'https://example.com/item');
  assert.equal(safe.safeUrl('/store'), '/store');
});

test('db/store-adapter: resolves sqlite vs postgres modes and bounds in-memory limiter store', () => {
  assert.equal(resolveStorageMode({}), 'sqlite');
  const pgEnv = {
    SAAS_MODE: 'true',
    SQL_HOST: 'db.local',
    SQL_USER: 'app',
    SQL_PASSWORD: 'pw',
    SQL_DB_NAME: 'dukkan',
  };
  assert.equal(resolveStorageMode(pgEnv), 'postgres');
  assert.equal(getDualModeCapabilities(pgEnv).multiReplicaReady, true);
  assert.equal(getDualModeCapabilities({}).multiReplicaReady, false);

  const limiterStore = createInMemoryLimiterStore(2);
  limiterStore.set('a', { count: 1, resetAt: Date.now() + 60_000 });
  limiterStore.set('b', { count: 2, resetAt: Date.now() + 60_000 });
  limiterStore.set('expired', { count: 1, resetAt: Date.now() - 10 });
  assert.equal(limiterStore.get('expired'), null);
  assert.deepEqual(limiterStore.get('a')?.count, 1);
  limiterStore.delete('a');
  assert.equal(limiterStore.get('a'), null);
});
