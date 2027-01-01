// Integration & edge-case tests for newly wired commercial HTTP routes,
// Moyasar/Tap webhooks, Redis RESP2 protocol/limiter, and ZATCA queue retry.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createSaasServer } from '../src/saas-server.js';
import {
  parseRedisUrl,
  encodeRespCommand,
  parseRespReply,
  createRedisLimiterStore,
  resolveLimiterCapabilities,
} from '../src/redis-limiter.js';

function tmpDir(prefix = 'dk-comm-int-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestApp(env = {}, fetchImpl) {
  const dir = tmpDir();
  const app = createApp({ dataDir: dir, setupToken: 'test-token', env, fetchImpl });
  app.data.admin = 'scrypt$test$owner-admin-configured';
  app.flush();
  const port = await app.start(0, '127.0.0.1');
  const cookie = `dukkan_session=${app.issueSession('owner')}`;
  const req = async (urlPath, opts = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      ...opts,
      headers: {
        cookie,
        'content-type': 'application/json',
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, text, json };
  };
  const close = async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, req, close, port };
}

test('commercial owner routes: integrations, email test, ZATCA settings, prepare idempotency & retry', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => ({ id: 'ok' }) };
  };
  const ctx = await startTestApp(
    {
      DEFAULT_COUNTRY: 'SA',
      EMAIL_FROM: 'no-reply@example.com',
      RESEND_API_KEY: 're_test_key',
      ZATCA_ENVIRONMENT: 'sandbox',
      ZATCA_CSID: 'csid_test',
      ZATCA_SECRET: 'sec_test',
      ZATCA_PRIVATE_KEY_PEM: 'dummy-pem',
      ZATCA_VAT_NUMBER: '300000000000003',
    },
    fakeFetch
  );
  try {
    // 1. Integrations readiness (9 items, secret-free)
    const integ = await ctx.req('/api/commercial/integrations');
    assert.equal(integ.status, 200);
    assert.equal(integ.json.country.code, 'SA');
    assert.equal(integ.json.readiness.totalCount, 9);
    assert.equal(integ.json.email.provider, 'resend');
    assert.equal(integ.json.email.configured, true);
    assert.ok(!integ.text.includes('re_test_key'));
    assert.ok(!integ.text.includes('sec_test'));

    // 2. Email test validation & success
    const badEmail = await ctx.req('/api/commercial/email/test', {
      method: 'POST',
      body: JSON.stringify({ to: 'invalid-email' }),
    });
    assert.equal(badEmail.status, 400);

    const okEmail = await ctx.req('/api/commercial/email/test', {
      method: 'POST',
      body: JSON.stringify({ to: 'owner@example.com' }),
    });
    assert.equal(okEmail.status, 200);
    assert.equal(okEmail.json.provider, 'resend');

    // 3. ZATCA settings validation & save
    const badVat = await ctx.req('/api/commercial/zatca/settings', {
      method: 'PUT',
      body: JSON.stringify({ vatNumber: '12345' }),
    });
    assert.equal(badVat.status, 400);

    const saveVat = await ctx.req('/api/commercial/zatca/settings', {
      method: 'PUT',
      body: JSON.stringify({
        sellerName: 'متجر النور',
        vatNumber: '300000000000003',
        crNumber: '1010123456',
        city: 'الرياض',
        environment: 'simulation',
      }),
    });
    assert.equal(saveVat.status, 200);
    assert.equal(saveVat.json.settings.environment, 'simulation');

    // 4. Seed a sale & prepare ZATCA XML/QR idempotently
    ctx.app.data.sales.push({
      id: 'sale-z-1',
      no: 501,
      at: '2027-01-01T10:00:00.000Z',
      taxRate: 15,
      items: [{ name: 'شاي', qty: 2, price: 10 }],
    });
    const prep1 = await ctx.req('/api/commercial/zatca/invoices/sale-z-1/prepare', {
      method: 'POST',
      body: JSON.stringify({ buyerName: 'شركة النجاح', buyerVatNumber: '300000000000013' }),
    });
    assert.equal(prep1.status, 201);
    assert.equal(prep1.json.idempotent, false);
    assert.equal(prep1.json.item.icv, 1);
    assert.equal(prep1.json.item.workflow.workflow, 'clearance');

    const prep2 = await ctx.req('/api/commercial/zatca/invoices/sale-z-1/prepare', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(prep2.status, 200);
    assert.equal(prep2.json.idempotent, true);
    assert.equal(prep2.json.item.icv, 1);

    // 5. Missing sale returns 404
    const miss = await ctx.req('/api/commercial/zatca/invoices/does-not-exist/prepare', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(miss.status, 404);

    // 6. Retry queue dispatches to Fatoora mock
    const retry = await ctx.req('/api/commercial/zatca/queue/retry', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.json.processed, 1);
    assert.equal(retry.json.succeeded, 1);

    const status = await ctx.req('/api/commercial/zatca/status');
    assert.equal(status.status, 200);
    assert.equal(status.json.counts.submitted, 1);
    assert.equal(calls.length, 2);
  } finally {
    await ctx.close();
  }
});

test('commercial email/ZATCA routes fail cleanly with 503 when unconfigured', async () => {
  const ctx = await startTestApp({
    EMAIL_FROM: '',
    RESEND_API_KEY: '',
    POSTMARK_SERVER_TOKEN: '',
    ZATCA_CSID: '',
    ZATCA_SECRET: '',
    ZATCA_PRIVATE_KEY_PEM: '',
    ZATCA_VAT_NUMBER: '',
  });
  try {
    const emailRes = await ctx.req('/api/commercial/email/test', {
      method: 'POST',
      body: JSON.stringify({ to: 'a@b.com' }),
    });
    assert.equal(emailRes.status, 503);
    assert.equal(emailRes.json.code, 'unconfigured');

    const retryRes = await ctx.req('/api/commercial/zatca/queue/retry', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(retryRes.status, 503);
    assert.equal(retryRes.json.code, 'unconfigured');
  } finally {
    await ctx.close();
  }
});

test('SaaS Moyasar & Tap webhooks verify timing-safe HMAC and reject tampering', async () => {
  const dir = tmpDir('dk-saas-wh-');
  const moyasarSecret = 'moyasar_wh_secret_123';
  const saas = createSaasServer({
    dataDir: dir,
    env: {
      SAAS_MODE: 'true',
      MOYASAR_WEBHOOK_SECRET: moyasarSecret,
      MOYASAR_SECRET_KEY: 'sk_test',
      MOYASAR_PUBLISHABLE_KEY: 'pk_test',
    },
  });
  const port = await saas.start(0, '127.0.0.1');
  try {
    // Missing Tap secret returns 503
    const tapUnconf = await fetch(`http://127.0.0.1:${port}/api/saas/webhooks/tap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'CAPTURED' }),
    });
    assert.equal(tapUnconf.status, 503);

    // Invalid Moyasar signature returns 401
    const payload = JSON.stringify({
      type: 'payment_paid',
      data: { id: 'pay_1', status: 'paid', amount: 15000, currency: 'SAR', metadata: { orderRef: 'ord-missing' } },
    });
    const badSig = await fetch(`http://127.0.0.1:${port}/api/saas/webhooks/moyasar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-moyasar-signature': 'bad' },
      body: payload,
    });
    assert.equal(badSig.status, 401);

    // Valid signature reaches payment lookup (returns 404 for unknown orderRef)
    const goodSig = crypto.createHmac('sha256', moyasarSecret).update(payload).digest('hex');
    const okSig = await fetch(`http://127.0.0.1:${port}/api/saas/webhooks/moyasar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-moyasar-signature': goodSig },
      body: payload,
    });
    assert.equal(okSig.status, 404);
  } finally {
    await saas.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redis-limiter parses URLs, encodes/decodes RESP2, and runs against a local mock Redis server', async () => {
  assert.equal(parseRedisUrl(''), null);
  assert.equal(parseRedisUrl('http://localhost:6379'), null);
  const parsed = parseRedisUrl('rediss://user:pass%40word@redis.internal:6380/2');
  assert.equal(parsed?.tls, true);
  assert.equal(parsed?.host, 'redis.internal');
  assert.equal(parsed?.port, 6380);
  assert.equal(parsed?.username, 'user');
  assert.equal(parsed?.password, 'pass@word');
  assert.equal(parsed?.db, 2);

  const cmd = encodeRespCommand(['SET', 'k', 'v']);
  assert.equal(cmd, '*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$1\r\nv\r\n');
  assert.equal(parseRespReply('+PONG\r\n')?.value, 'PONG');
  assert.equal(parseRespReply(':42\r\n')?.value, 42);
  assert.equal(parseRespReply('$-1\r\n')?.value, null);
  assert.equal(parseRespReply('$5\r\nhello\r\n')?.value, 'hello');
  assert.ok(parseRespReply('-ERR boom\r\n')?.error);

  assert.equal(resolveLimiterCapabilities({}).backend, 'in-memory');
  assert.equal(resolveLimiterCapabilities({ REDIS_URL: 'redis://127.0.0.1:6379' }).backend, 'redis');

  // Minimal RESP2 server for end-to-end client verification
  const kv = new Map();
  const mockServer = net.createServer((sock) => {
    sock.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (text.includes('PING')) sock.write('+PONG\r\n');
      else if (text.includes('SET')) {
        const parts = text.split('\r\n');
        kv.set(parts[4], parts[6]);
        sock.write('+OK\r\n');
      } else if (text.includes('GET')) {
        const parts = text.split('\r\n');
        const v = kv.get(parts[4]);
        sock.write(v ? `$${Buffer.byteLength(v)}\r\n${v}\r\n` : '$-1\r\n');
      } else if (text.includes('DEL')) {
        const parts = text.split('\r\n');
        kv.delete(parts[4]);
        sock.write(':1\r\n');
      }
    });
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = mockServer.address();
  const store = createRedisLimiterStore(`redis://127.0.0.1:${addr.port}`);
  try {
    const ping = await store.ping();
    assert.equal(ping.ok, true);
    const rec = { count: 3, resetAt: Date.now() + 60_000 };
    await store.set('ip:1', rec);
    const got = await store.get('ip:1');
    assert.equal(got?.count, 3);
    await store.delete('ip:1');
    assert.equal(await store.get('ip:1'), null);
  } finally {
    await new Promise((r) => mockServer.close(() => r(undefined)));
  }
});
