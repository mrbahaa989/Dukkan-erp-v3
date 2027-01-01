import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createApp } from '../src/app.js';
import { esc, html, raw, safeUrl, safeColor } from '../src/safe-html.js';

test('safe-html escapes XSS payloads automatically while preserving trusted raw fragments', () => {
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(2)">',
    `"'&<>/`,
    'لبن <b onmouseover=alert(3)>طازج</b> & "عرض"',
  ];

  for (const p of payloads) {
    const out = html`<div class="item">${p}</div>`.toString();
    assert.ok(!out.includes('<script'), `Unescaped script tag in: ${out}`);
    assert.ok(!out.includes('<img'), `Unescaped img tag in: ${out}`);
    assert.ok(!out.includes('<b '), `Unescaped b tag in: ${out}`);
    assert.ok(out.includes(esc(p)));
  }

  const nested = html`<ul>
    ${payloads.map((p) => html`<li>${p}</li>`)}
  </ul>`.toString();
  assert.equal((nested.match(/<li>/g) || []).length, payloads.length);
  assert.ok(!nested.includes('<script>'));

  const withTrusted = html`<span>${raw('<i>✓</i>')} ${'<b>text</b>'}</span>`.toString();
  assert.ok(withTrusted.includes('<i>✓</i>'));
  assert.ok(withTrusted.includes('&lt;b&gt;text&lt;/b&gt;'));
});

test('safeUrl blocks dangerous schemes and safeColor accepts only hex colors', () => {
  assert.equal(safeUrl('javascript:alert(1)'), '#');
  assert.equal(safeUrl('JAVASCRIPT:alert(1)'), '#');
  assert.equal(safeUrl('data:text/html,<script>alert(1)</script>'), '#');
  assert.equal(safeUrl('//evil.example/x'), '#');
  assert.equal(safeUrl('#pos'), '#pos');
  assert.equal(safeUrl('/store'), '/store');
  assert.equal(safeUrl('https://www.openstreetmap.org/?mlat=30'), 'https://www.openstreetmap.org/?mlat=30');
  assert.equal(safeUrl('mailto:test@example.com'), 'mailto:test@example.com');

  assert.equal(safeColor('#059669'), '#059669');
  assert.equal(safeColor('#fff'), '#fff');
  assert.equal(safeColor('red; background:url(javascript:alert(1))'), '#059669');
  assert.equal(safeColor('expression(alert(1))', '#000'), '#000');
});

test('browser public/safe-html.js matches server safe-html behavior', () => {
  const code = fs.readFileSync(path.join(process.cwd(), 'public', 'safe-html.js'), 'utf8');
  const ctx = { URL, Symbol, console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  assert.equal(typeof ctx.safeHtml, 'function');
  assert.equal(ctx.safeHtml`<b>${'<script>x</script>'}</b>`.toString(), '<b>&lt;script&gt;x&lt;/script&gt;</b>');
  assert.equal(ctx.safeUrl('javascript:void(0)'), '#');
  assert.equal(ctx.safeColor('blue;color:red'), '#059669');
});

test('admin route handlers use async password verification without sync scrypt blocking', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'routes-admin.js'), 'utf8');
  assert.ok(!/\bverifyPassword\(/.test(src), 'Expected no synchronous verifyPassword() calls in src/routes-admin.js');
  assert.ok(src.includes('verifyPasswordAsync'));
});

test('/api/public/account/session returns 200 for guests while /api/public/account/me stays 401', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-session-probe-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const sRes = await fetch(`${base}/api/public/account/session`);
    assert.equal(sRes.status, 200);
    const sJson = await sRes.json();
    assert.equal(sJson.ok, true);
    assert.equal(sJson.authenticated, false);
    assert.equal(sJson.account, null);

    const mRes = await fetch(`${base}/api/public/account/me`);
    assert.equal(mRes.status, 401);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('frontend dynamic URLs, brand logos, and colors are sanitized against XSS and protocol-relative redirects', () => {
  const readPub = (f) => fs.readFileSync(path.join(process.cwd(), 'public', f), 'utf8');
  assert.match(readPub('pages-growth-ops.js'), /startsWith\('\/\/'\)/);
  assert.match(readPub('pages-growth.js'), /safeColor/);
  assert.match(readPub('pages-growth.js'), /safeUrl/);
  assert.match(readPub('pages-enterprise.js'), /safeUrl.*d\.qrUrl/);
  assert.match(readPub('pages-orders.js'), /safeUrl.*o\.trackingUrl/);
  assert.match(readPub('pages-orders.js'), /safeUrl.*m\.link/);
  assert.match(readPub('pages-rep-app.js'), /safeUrl.*rel\.downloadUrl/);
  assert.match(readPub('pages-crm-growth.js'), /safeUrl.*a\.href/);
  assert.match(readPub('pages-launch.js'), /safeUrl.*st\.href/);
  assert.match(readPub('core-pages.js'), /safeUrl.*s\.brandLogo/);
  assert.match(readPub('core-pages.js'), /safeColor.*s\.brandColor/);
});

test('public/*.js contains zero direct innerHTML= or insertAdjacentHTML writes outside safe-html.js', () => {
  const pubDir = path.join(process.cwd(), 'public');
  const files = fs.readdirSync(pubDir).filter((f) => f.endsWith('.js') && f !== 'safe-html.js');
  const offenders = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(pubDir, f), 'utf8');
    if (/\.innerHTML\s*=|insertAdjacentHTML\s*\(/.test(src)) {
      offenders.push(f);
    }
  }
  assert.deepEqual(offenders, [], `Unsafe DOM HTML sink found in: ${offenders.join(', ')}`);
});
