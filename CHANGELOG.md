# Changelog

All notable changes to **Dukkan ERP** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.0] — 2027-01-01

### Added
- **Storefront account module**: Extracted customer account modal logic (auth, orders, addresses, profile) into `public/store-account.js` using 100% `safeHtml` / `DK_SAFE.setHtml`, automatically bundled by `scripts/build-assets.mjs`.
- **Backend & frontend modularization wave**:
  - Backend: Extracted `src/routes-sales-csv.js`, `src/field-reps-sales.js`, `src/command-center-engines.js`, `src/sync-apply-sales.js`, `src/eta-docs.js`, `src/routes-reps-owner.js`, `src/app-wiring.js`, and `src/rep-security-risk.js` while preserving 100% of exports.
  - Frontend: Extracted `public/pages-reps-tabs.js` (`window.DK_REPS_TABS`), `public/pages-rep-app-views.js` (`window.DK_REP_APP_VIEWS`), and `public/saas-admin-views.js` (`window.DK_SAAS_ADMIN_VIEWS`).
- **Expanded automated tests**:
  - Added `test/admin-modules.test.js` and `test/sqlite-migration-contracts.test.js` (PG schema parity, `VACUUM INTO` & JSON backup integrity/restore round-trip, idempotent legacy `dukkan.json` migration, and dual-process exclusive locking).
  - Added static XSS regression test in `test/security-xss.test.js` enforcing zero direct `.innerHTML =` or `insertAdjacentHTML(` writes across `public/*.js` outside `public/safe-html.js`.
  - Added Playwright E2E coverage in `test/e2e/hardened-pages.spec.mjs` and `test/e2e/full-coverage.spec.mjs` covering `#purchases`, `#accounting`, `#reps`, `#eta`, `#hardware`, `#owner`, `#command` (all 6 tabs), `#pos` discount & mixed split-payment checkout, `#launch`, `/inbox`, XSS payload regression, and mobile RTL/LTR overflow checks.
  - Added `test/hardening-upgrades.test.js` (9 unit tests covering async scrypt HQ/backup helpers, HMAC PIN fingerprints, security headers, Firebase env config, receipt CSP, and dual-mode storage contract) and `test/commercial-foundation.test.js` (6 unit tests covering Egypt/GCC country profiles, ZATCA Phase 2 XML/TLV/hash chaining, unified payment webhooks, email escaping, dynamic add-on labels, and 9-item readiness matrix).
- **Egypt & GCC commercial readiness foundation**:
  - Added `src/country-compliance.js` with profiles for `EG`, `SA`, `AE`, `KW`, `QA`, `BH`, `OM` (currency, 2/3 decimal precision, default VAT rate, tax system, timezone, dial code, payment gateways, data law reference) and multi-currency pricing catalog (`EGP`, `SAR`, `AED`, `USD`).
  - Added `src/zatca.js` implementing ZATCA Phase 2 (Fatoora) core primitives: XML escaping, SHA-256 invoice hash & PIH chaining, Tags 1–9 TLV QR encoder/decoder, B2B/B2C workflow planner, UBL XML builder, and readiness check.
  - Added `src/payment-gateway.js` unified adapter for Egypt (`paymob`) and GCC (`moyasar`, `tap`) with timing-safe HMAC webhook verification and `manual` fallback, plus `src/email-notifier.js` zero-dependency transactional email adapter (`resend` / `postmark`) with XSS-safe Arabic RTL templates.
  - Added public read-only `GET /api/commercial/catalog?country=...` in `src/app.js`, expanded `src/integrations-readiness.js` from 6 to 9 readiness items (`zatca`, `gcc_payments`, `email`), documented Egypt & GCC launch pricing/onboarding in `docs/GCC-AND-COMMERCIAL-GO-LIVE.md`, and replaced hardcoded EGP add-on labels in `src/saas-plans.js` with dynamic country-aware pricing labels.
- **Dual-mode storage contract & CI upgrades**:
  - Added `src/db/store-adapter.ts` defining the shared single-store (SQLite) and multi-tenant SaaS (PostgreSQL) adapter contract (`StorageMode`, `SharedLimiterStore`, `resolveStorageMode`, `getDualModeCapabilities`, `createInMemoryLimiterStore`).
  - Added `format:all` and `test:coverage` scripts in `package.json`, included `test/hardening-upgrades.test.js` in `test:hardening`, switched CI `verify` to `npm run test:coverage`, and added a `postgres-smoke` job with `postgres:16-alpine` in `.github/workflows/ci.yml`.
  - Documented optional `PIN_LOOKUP_SECRET`, `DUKKAN_PREFERRED_STORAGE`, `FIREBASE_*`, `DEFAULT_COUNTRY`, `ZATCA_*`, `MOYASAR_*`, `TAP_*`, `EMAIL_FROM`, `RESEND_API_KEY`, and `POSTMARK_SERVER_TOKEN` in `.env.example`.

- **Commercial routes, webhooks & VPS production stack**:
  - Added `src/commercial-routes.js` (`GET /api/commercial/integrations`, `POST /api/commercial/email/test`, `GET /api/commercial/zatca/status`, `PUT /api/commercial/zatca/settings`, `POST /api/commercial/zatca/invoices/:saleId/prepare`, `POST /api/commercial/zatca/queue/retry`) and surfaced a `safeHtml`-rendered integration readiness, email test, and ZATCA settings panel on `#launch`.
  - Wired timing-safe HMAC-verified `POST /api/saas/webhooks/moyasar` (with idempotency, currency/amount validation, and optional Resend confirmation receipt), `POST /api/saas/webhooks/tap` guard, `POST /api/saas/admin/integrations/email-test`, and `moyasarConfigured` / `tapConfigured` / `emailConfigured` flags in `/api/saas/admin/overview`.
  - Added zero-dependency RESP2 Redis limiter adapter (`src/redis-limiter.js`), transactional PostgreSQL SaaS write helpers (`src/db/repository-writes.ts`), and exposed `storageMode` & `redis` status in `/health/ready`.
  - Upgraded `deploy/docker-compose.yml` with private-networked PostgreSQL 16 + Redis 7 + healthchecks behind Caddy TLS, and added `docker-compose.full-stack.production.yml` and `Caddyfile.full-stack` (activating the previously skipped production stack test).
  - Decoupled `src/lib/firebase-admin.ts` from static `firebase-applet-config.json` imports in favor of env-first initialization (`FIREBASE_PROJECT_ID` / `GOOGLE_CLOUD_PROJECT`).
  - Added `test/commercial-integrations.test.js` covering commercial HTTP routes, ZATCA idempotency/retry, unconfigured `503` responses, Moyasar/Tap HMAC webhooks, and mock RESP2 Redis operations.

### Changed
- **Unified version bumped to `2.1.0`**: Updated `package.json`, `desktop/package.json`, `public/sw.js` (`dukkan-shell-v2.1.0-r1`), and `test/hardening-qa.test.js`.
- **100% strict TypeScript backend coverage**: Expanded `tsconfig.strict.json` to cover all **112 / 112** backend `src/*.js` modules cleanly.
- **Security & performance hardening**:
  - Switched HQ instance heartbeat verification (`src/hq-store-schema.js`, `src/hq-store.js`, `src/hq-routes.js`) and encrypted backup create/verify routes (`src/secrets-vault.js`, `src/enterprise-suite.js`) to non-blocking async `scrypt` while keeping sync helpers for compatibility.
  - Added keyed HMAC-SHA256 PIN fingerprinting (`ensurePinLookupKey`, `pinFingerprint` in `src/auth.js`) for O(1) PIN uniqueness checks in `src/routes-admin.js` with lazy `pinFp` / `staffPinFp` backfill while retaining `scrypt` for authentication.
  - Added `Permissions-Policy` and HTTPS/production-conditional `HSTS` headers via `securityHeaders(req, env)` in `src/http.js` and `src/app-static.js`; added `resolveFirebaseClientConfig(env)` for env-first `/firebase-applet-config.json`.
  - Escaped dynamic report labels/date ranges in `public/pages-launch.js` and `public/pages-fin.js` print HTML, and added a strict CSP `<meta>` tag to the silent thermal receipt HTML payload in `public/pos-ui.js`.
- **Expanded strict TypeScript checking**: Increased `tsconfig.strict.json` coverage from 27 to 72 backend `.js` modules.
- **Completed `safeHtml` / `DK_SAFE.setHtml` rollout across all `public/*.js`**: Eliminated all direct `.innerHTML =` and `insertAdjacentHTML(` writes across public, customer-facing, ERP, POS, command, admin, and SaaS scripts (loaded `/safe-html.js` on `track.html`, `receipt.html`, `portal.html`, `signup.html`, and `inbox.html`), keeping `public/pos-ui.js` under 700 lines.
- **Modularization waves**: Split `src/routes-admin.js` (`routes-admin-sync.js`, `routes-admin-backups.js`), `src/hq-store.js` (`hq-store-schema.js`, `hq-store-licenses.js`), `src/books.js` (`books-purchases.js`), `src/routes-sales.js`, `src/field-reps.js`, `src/command-center.js`, `src/sync-apply.js`, `src/eta.js`, `src/routes-reps.js`, `src/app.js`, `src/rep-security.js`, `public/pages-reps.js`, `public/pages-rep-app.js`, and `public/saas-admin.js`.
- **Cleaned duplicate script tags** in `public/saas-admin.html` (`safe-html.js` and `saas-admin-tabs.js`).

## [2.0.0] — 2026-12-31

### Added
- **Full asset bundling for all 15 HTML pages**: `scripts/build-assets.mjs` now flattens CSS `@import` rules (`landing.css`, `public-pages.css`), minifies JS/CSS with SHA-256 hashes, and rewrites all 14 standalone HTML pages in addition to `index.html`.
- **Standalone HTML resolution helper**: `resolvePublicHtmlPath()` in `src/app-static.js` serves bundled `dist/public/*.html` and `dist/public/sw.js` with `no-cache` while serving hashed `/dist-assets/*` with `public, max-age=31536000, immutable`.
- **External vault key enforcement**: Added `getVaultKeyStatus()` and `REQUIRE_EXTERNAL_VAULT_KEY=true` support in `src/secrets-vault.js`, `src/integrations-readiness.js`, `scripts/production-preflight.mjs`, and `.env.example`.
- **PostgreSQL contract & performance tests**: Added `test/pg-contract.test.js` and `test/e2e/perf-and-bundle.spec.mjs`, plus HTTP p50/p95 and bundle-budget metrics in `scripts/load-benchmark.mjs`.
- **New npm scripts**: `test:security`, `test:pg`, and `format:check:all` (now enforced in `.github/workflows/ci.yml`).
- **Release documentation**: Added `CHANGELOG.md` and `docs/RELEASE_NOTES_v2.0.0.md`.

### Changed
- **Unified version to `2.0.0`**: Updated `package.json`, `package-lock.json`, `desktop/package.json`, `public/sw.js`, `public/cloud-sync.js`, `public/landing-schema.json`, `public/guide.html`, `src/rep-security.js`, `README.md`, and delivery documentation.
- **Template & URL hardening**: Rolled out `safeHtml` / `DK_SAFE.setHtml` and `safeUrl` sanitization across `public/store.js`, `public/pos-ui.js`, `public/pages-fin.js`, `public/pages-reps.js`, `public/pages-enterprise.js`, `public/core-pages.js`, `public/receipt.js`, `public/track.js`, `public/portal.js`, and `public/app.js`.
- **Modularized `src/routes-admin.js`**: Extracted multi-device sync transport & branch summary into `src/routes-admin-sync.js` and tamper-safe backup/restore routes into `src/routes-admin-backups.js`.
- **Single lockfile**: Removed duplicate `bun.lock` and synchronized `package-lock.json` to `2.0.0`.
- **Dependency hygiene**: Added `overrides.minimatch` (`^11.0.33`) and unified Prettier formatting across all JS/TS/MJS/test files.

### Fixed
- **Onboarding wizard name collision**: Renamed the 3-step command-center template wizard in `public/pages-command.js` to `openCommandOnboardingWizard` so it no longer overwrites the 5-step onboarding wizard (`#onbWiz`) used by `#launch`.
- **Duplicate floating language toggle on mobile**: Updated `public/i18n-pages.js` to skip/remove `#dkFloatingLangBtn` inside `#app` views that already provide a native language toggle, preventing overlap with the password input on mobile viewports.
- **Playwright E2E runner compatibility**: Added optional `PLAYWRIGHT_EXECUTABLE_PATH` support in `playwright.config.mjs`.

## [1.9.0] — Prior Release
- Commercial readiness pack, `#owner` central console, `#command` 5-engine decision center, ETA e-Invoice/e-Receipt sandbox pipeline, SQLite v2 indexes, multi-tenant SaaS architecture, WhatsApp Cloud API inbox, and Windows/Android packaging workflows.
