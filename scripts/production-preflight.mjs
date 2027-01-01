#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const envFile = process.argv[2] || '.env';
if (!existsSync(envFile)) {
  console.error(
    `Missing ${envFile}. Generate it with: npm run init:env -- --mode shop --domain your-domain.example --out ${envFile}`
  );
  process.exit(1);
}

const values = {};
for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && !m[1].startsWith('#')) values[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}

const errors = [];
const warnings = [];
const hasWeak = (v) => /REPLACE|CHANGE|example/i.test(String(v || ''));

if (
  !values.DUKKAN_DOMAIN ||
  values.DUKKAN_DOMAIN === 'erp.example.com' ||
  !/^[a-z0-9.-]+$/i.test(values.DUKKAN_DOMAIN)
) {
  errors.push('Set a real DUKKAN_DOMAIN (DNS must point to this server).');
}
if (!values.SETUP_TOKEN || values.SETUP_TOKEN.length < 48 || hasWeak(values.SETUP_TOKEN)) {
  errors.push('SETUP_TOKEN must be a unique random value of at least 48 characters.');
}
if (values.DEMO_MODE === 'true') {
  errors.push('DEMO_MODE must not be enabled for a customer installation.');
}
if (values.DUKKAN_VAULT_KEY && (values.DUKKAN_VAULT_KEY.length < 32 || hasWeak(values.DUKKAN_VAULT_KEY))) {
  errors.push('DUKKAN_VAULT_KEY must be a unique random value of at least 32 characters.');
}
if (
  values.SAAS_MODE === 'true' &&
  (!values.SAAS_ADMIN_KEY || values.SAAS_ADMIN_KEY.length < 16 || hasWeak(values.SAAS_ADMIN_KEY))
) {
  errors.push('SAAS_ADMIN_KEY must be at least 16 random characters when SAAS_MODE=true.');
}

if (!values.DUKKAN_VAULT_KEY) {
  if (values.REQUIRE_EXTERNAL_VAULT_KEY === 'true') {
    errors.push('DUKKAN_VAULT_KEY is required when REQUIRE_EXTERNAL_VAULT_KEY=true.');
  } else {
    warnings.push(
      'DUKKAN_VAULT_KEY is not set; required externally before storing live encrypted ETA tax credentials.'
    );
  }
}
if (!values.LICENSE_INTEGRITY_SECRET) {
  warnings.push('LICENSE_INTEGRITY_SECRET is not set; server will fall back to per-install generated secret.');
}
if (values.TRUST_PROXY !== 'true') {
  warnings.push(
    'TRUST_PROXY is not set to true; enable it when running behind HTTPS reverse proxy (Caddy/Nginx/Cloudflare).'
  );
}
if (!values.BACKUP_RCLONE_REMOTE) {
  warnings.push('BACKUP_RCLONE_REMOTE is not set; backups remain local-only until configured.');
}

if (errors.length) {
  console.error('Production preflight failed:');
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}

console.log('Production environment checks passed.');
if (warnings.length) {
  console.log('Advisory warnings before commercial launch:');
  for (const w of warnings) console.log(`- ${w}`);
}
console.log(
  'Important: this validates configuration shape only, not DNS, TLS, backups, integrations, tax compliance, or security acceptance.'
);
