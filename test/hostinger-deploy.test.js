import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('deploy: .env.vps.example exists and defines all production & Hostinger keys without real secrets', () => {
  const src = fs.readFileSync(path.resolve('deploy/.env.vps.example'), 'utf8');
  for (const key of [
    'DOMAIN=',
    'DUKKAN_DOMAIN=',
    'APP_URL=',
    'SETUP_TOKEN=',
    'DUKKAN_VAULT_KEY=',
    'LICENSE_INTEGRITY_SECRET=',
    'BACKUP_ENCRYPTION_KEY=',
    'PIN_LOOKUP_SECRET=',
    'SQL_DB_NAME=',
    'SQL_USER=',
    'SQL_PASSWORD=',
    'REDIS_PASSWORD=',
    'TRUST_PROXY=true',
    'ALLOW_IFRAME=0',
    'DEMO_MODE=false',
    'SQLITE_SYNCHRONOUS=FULL',
    'BACKUP_RCLONE_REMOTE=',
    'MONITOR_ALERT_WEBHOOK_URL=',
  ]) {
    assert.ok(src.includes(key), `missing ${key} in deploy/.env.vps.example`);
  }
  assert.doesNotMatch(src, /SETUP_TOKEN=.{8,}/);
  assert.doesNotMatch(src, /DUKKAN_VAULT_KEY=.{8,}/);
  assert.doesNotMatch(src, /SQL_PASSWORD=.{8,}/);
  assert.doesNotMatch(src, /REDIS_PASSWORD=.{8,}/);
});

test('deploy: install.sh and backup-offsite.sh pass bash syntax check and harden production setup', () => {
  execFileSync('bash', ['-n', 'deploy/install.sh']);
  execFileSync('bash', ['-n', 'deploy/backup-offsite.sh']);
  const install = fs.readFileSync(path.resolve('deploy/install.sh'), 'utf8');
  for (const secret of [
    'SETUP_TOKEN',
    'DUKKAN_VAULT_KEY',
    'LICENSE_INTEGRITY_SECRET',
    'BACKUP_ENCRYPTION_KEY',
    'PIN_LOOKUP_SECRET',
    'SQL_PASSWORD',
    'REDIS_PASSWORD',
  ]) {
    assert.match(install, new RegExp(`ensure_secret\\s+${secret}`), `install.sh must auto-generate ${secret}`);
  }
  assert.match(install, /\/health\/ready/);
  assert.match(install, /chmod 600 \.env\.vps/);

  const backup = fs.readFileSync(path.resolve('deploy/backup-offsite.sh'), 'utf8');
  assert.match(backup, /ENV_FILE=.*deploy\/\.env\.vps/);
  assert.match(backup, /docker exec -e PGPASSWORD=[\s\S]*pg_dump/);
  assert.match(backup, /chmod 600 "\$ARCHIVE"/);
});

test('deploy: docker-compose.yml and Caddyfile enforce private DB/Redis, log rotation, and security headers', () => {
  const compose = fs.readFileSync(path.resolve('deploy/docker-compose.yml'), 'utf8');
  assert.match(compose, /dukkan-private/);
  assert.match(compose, /internal:\s*true/);
  assert.doesNotMatch(compose, /"5432:5432"/);
  assert.doesNotMatch(compose, /"6379:6379"/);
  assert.match(compose, /max-size:\s*"10m"/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /ALLOW_IFRAME=0/);
  assert.match(compose, /DEMO_MODE=false/);
  assert.match(compose, /BACKUP_DIR=\/app\/backups/);

  const caddy = fs.readFileSync(path.resolve('deploy/Caddyfile'), 'utf8');
  assert.match(caddy, /max_size 15MB/);
  assert.match(caddy, /-Server/);
  assert.match(caddy, /Strict-Transport-Security/);
  assert.match(caddy, /X-Content-Type-Options "nosniff"/);
  assert.match(caddy, /X-Frame-Options "SAMEORIGIN"/);
  assert.match(caddy, /Permissions-Policy/);
});

test('deploy: server.js loads .env via dotenv/config for non-Docker Node.js hosts', () => {
  const srv = fs.readFileSync(path.resolve('server.js'), 'utf8');
  assert.match(srv, /^import 'dotenv\/config';/m);
});

test('deploy: Hostinger Arabic deployment guide exists', () => {
  const guide = fs.readFileSync(path.resolve('deploy/HOSTINGER_DEPLOY_AR.md'), 'utf8');
  assert.match(guide, /Hostinger VPS/);
  assert.match(guide, /deploy\/install\.sh/);
  assert.match(guide, /backup-offsite\.sh/);
  assert.match(guide, /post-deploy-smoke\.mjs/);
});

test('deploy: full-stack Compose, Caddy, CI workflow, E2E runner, and npm scripts are hardened', () => {
  const fsCompose = fs.readFileSync(path.resolve('docker-compose.full-stack.production.yml'), 'utf8');
  assert.match(fsCompose, /no-new-privileges:true/);
  assert.match(fsCompose, /max-size:\s*"10m"/);
  assert.match(fsCompose, /dukkan_data:\/app\/data/);
  assert.match(fsCompose, /DEMO_MODE:\s*"false"/);
  assert.match(fsCompose, /ALLOW_IFRAME:\s*"0"/);

  const fsCaddy = fs.readFileSync(path.resolve('Caddyfile.full-stack'), 'utf8');
  assert.match(fsCaddy, /max_size 15MB/);
  assert.match(fsCaddy, /-Server/);

  const ci = fs.readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /bash -n deploy\/install\.sh/);
  assert.match(ci, /node --check scripts\/production-preflight\.mjs/);
  assert.match(ci, /node --check scripts\/post-deploy-smoke\.mjs/);
  assert.match(ci, /npm run audit:golive/);

  const e2e = fs.readFileSync(path.resolve('scripts/run-e2e.mjs'), 'utf8');
  assert.match(e2e, /3199/);
  assert.match(e2e, /server\.once\('exit'/);

  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.ok(pkg.scripts['check:deploy']);
  assert.ok(pkg.scripts.smoke);
});
