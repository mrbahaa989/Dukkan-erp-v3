import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

async function startTempApp(envOverrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sec-audit-'));
  const app = createApp({ dataDir: dir, env: { ...envOverrides } });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const close = async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, base, close };
}

test('security: /hooks/order rejects requests when hookKey is empty or missing', async () => {
  const { app, base, close } = await startTempApp();
  try {
    app.data.settings.hookKey = '';
    const res = await fetch(`${base}/hooks/order`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'ord-1', items: [] }),
    });
    assert.equal(res.status, 403);
  } finally {
    await close();
  }
});

test('security: WhatsApp webhook verification enforces exact constant-time token match', async () => {
  const { base, close } = await startTempApp({ WHATSAPP_VERIFY_TOKEN: 'verify-secret-token-2026' });
  try {
    const bad = await fetch(`${base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123`);
    assert.equal(bad.status, 403);

    const ok = await fetch(
      `${base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-secret-token-2026&hub.challenge=abc123`
    );
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'abc123');
  } finally {
    await close();
  }
});

test('security: cross-origin POST /api/logout is blocked while same-origin succeeds', async () => {
  const { base, close } = await startTempApp();
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'محل الأمان', password: 'StrongPassword123!' }),
    });
    assert.equal(setup.status, 200);
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];

    const cross = await fetch(`${base}/api/logout`, {
      method: 'POST',
      headers: { cookie, origin: 'https://untrusted.example' },
    });
    assert.equal(cross.status, 403);

    // Session must remain active after blocked cross-origin logout
    const stillIn = await fetch(`${base}/api/session`, { headers: { cookie } });
    assert.equal((await stillIn.json()).authed, true);

    const same = await fetch(`${base}/api/logout`, {
      method: 'POST',
      headers: { cookie, origin: base },
    });
    assert.equal(same.status, 200);

    const afterOut = await fetch(`${base}/api/session`, { headers: { cookie } });
    assert.equal((await afterOut.json()).authed, false);
  } finally {
    await close();
  }
});
