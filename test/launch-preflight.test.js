import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildProductionEnvContent } from '../scripts/init-production-env.mjs';

test('.env.example documents production, SaaS, ETA, HQ, and backup keys with zero committed secrets', () => {
  const envExample = fs.readFileSync(path.resolve('.env.example'), 'utf8');
  for (const key of [
    'DUKKAN_DOMAIN=',
    'SETUP_TOKEN=',
    'DUKKAN_VAULT_KEY=',
    'LICENSE_INTEGRITY_SECRET=',
    'SAAS_MODE=',
    'SAAS_ADMIN_KEY=',
    'DESKTOP_DOWNLOAD_URL=',
    'ETA_CLIENT_ID=',
    'ETA_SIGNER_URL=',
    'WHATSAPP_ACCESS_TOKEN=',
    'PAYMOB_SECRET_KEY=',
    'BACKUP_RCLONE_REMOTE=',
    'HQ_SERVER_URL=',
  ]) {
    assert.ok(envExample.includes(key), `Missing ${key} in .env.example`);
  }
  assert.doesNotMatch(envExample, /AIza[0-9A-Za-z_-]{30,}|sk-[a-zA-Z0-9]{20,}|EAA[a-zA-Z0-9]{30,}/);
});

test('init-production-env generates valid configs passing production-preflight for shop and saas modes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-preflight-'));
  try {
    for (const mode of ['shop', 'saas']) {
      const envPath = path.join(dir, `.env.${mode}`);
      const content = buildProductionEnvContent({
        mode,
        domain: 'shop.dukkan-test.eg',
        backupRemote: 'r2:dukkan-backups',
      });
      fs.writeFileSync(envPath, content, { mode: 0o600 });
      const out = execFileSync(process.execPath, ['scripts/production-preflight.mjs', envPath], {
        encoding: 'utf8',
      });
      assert.match(out, /Production environment checks passed/);
    }

    // Weak SaaS env without admin key must fail preflight
    const badPath = path.join(dir, '.env.bad');
    fs.writeFileSync(
      badPath,
      'DUKKAN_DOMAIN=shop.dukkan-test.eg\nSETUP_TOKEN=' + 'a'.repeat(48) + '\nSAAS_MODE=true\nSAAS_ADMIN_KEY=short\n'
    );
    assert.throws(() => {
      execFileSync(process.execPath, ['scripts/production-preflight.mjs', badPath], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('deploy/Dockerfile uses multi-stage ESBuild build and non-root node user', () => {
  const df = fs.readFileSync(path.resolve('deploy/Dockerfile'), 'utf8');
  assert.match(df, /FROM node:22-alpine AS builder/);
  assert.match(df, /npm run build/);
  assert.match(df, /COPY --from=builder.*\/app\/dist \.\/dist/);
  assert.match(df, /npm ci --omit=dev/);
  assert.match(df, /USER node/);
  assert.match(df, /HEALTHCHECK/);
});
