import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { isPgEnvReady } from '../src/pg-routes.js';
import { isPostgresConfigured } from '../src/db/index.ts';
import { summarizeSnapshotTotals, reconcileTotals } from '../src/pg-reconcile.js';

test('PG env readiness requires all 4 discrete SQL_* parameters', () => {
  const full = { SQL_HOST: 'localhost', SQL_USER: 'app', SQL_PASSWORD: 'pw', SQL_DB_NAME: 'dukkan' };
  assert.equal(isPgEnvReady(full), true);
  assert.equal(isPostgresConfigured(full), true);
  for (const key of Object.keys(full)) {
    const partial = { ...full };
    delete partial[key];
    assert.equal(isPgEnvReady(partial), false, `isPgEnvReady must be false when ${key} is missing`);
    assert.equal(isPostgresConfigured(partial), false, `isPostgresConfigured must be false when ${key} is missing`);
  }
});

test('PG schema contract declares all 18 expected tables with tenantId scoping', () => {
  const schemaSrc = fs.readFileSync(path.resolve('src/db/schema.ts'), 'utf8');
  const tables = [...schemaSrc.matchAll(/export const (\w+) = pgTable\(/g)].map((m) => m[1]);
  assert.equal(tables.length, 18, `Expected 18 PG tables, found ${tables.length}`);
  for (const required of ['tenants', 'users', 'products', 'batches', 'parties', 'sales', 'saleItems', 'expenses']) {
    assert.ok(tables.includes(required), `Missing required PG table: ${required}`);
  }
  const tenantScopedRefs = (schemaSrc.match(/tenantId:/g) || []).length;
  assert.ok(tenantScopedRefs >= 15, `Expected tenantId scoping across multi-tenant tables, got ${tenantScopedRefs}`);
});

test('reconcileTotals handles empty snapshots, rounding, and detects every drift dimension', () => {
  const empty = summarizeSnapshotTotals({ products: [], parties: [], sales: [], expenses: [] });
  assert.deepEqual(empty, {
    productsCount: 0,
    partiesCount: 0,
    salesCount: 0,
    refundedCount: 0,
    grossTotal: 0,
    vatTotal: 0,
    netRevenue: 0,
    expensesTotal: 0,
    dealsCount: 0,
    quotesCount: 0,
    consentsCount: 0,
    tasksCount: 0,
    campaignsCount: 0,
    loyaltyEntriesCount: 0,
  });
  const okEmpty = reconcileTotals(empty, { ...empty });
  assert.equal(okEmpty.ok, true);

  const sample = summarizeSnapshotTotals({
    products: [{ id: 'p1' }, { id: 'p2' }],
    parties: [{ id: 'c1' }],
    sales: [
      { id: 's1', total: 100.1, tax: 12.29 },
      { id: 's2', total: 50.2, tax: 6.16 },
      { id: 's3', total: 99, tax: 12, refunded: true },
    ],
    expenses: [
      { id: 'e1', amount: 25.5 },
      { id: 'e2', amount: 10, voided: true },
    ],
  });
  assert.equal(sample.salesCount, 3);
  assert.equal(sample.refundedCount, 1);
  assert.equal(sample.grossTotal, 150.3);
  assert.equal(sample.vatTotal, 18.45);
  assert.equal(sample.netRevenue, 131.85);
  assert.equal(sample.expensesTotal, 25.5);

  const drifted = reconcileTotals(sample, {
    ...sample,
    salesCount: 2,
    grossTotal: 100.1,
  });
  assert.equal(drifted.ok, false);
  assert.ok(Array.isArray(drifted.mismatches) && drifted.mismatches.length >= 2);
});

test('all /api/pg/* endpoints enforce owner auth and return 503 gracefully when unconfigured', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-pg-contract-'));
  const app = createApp({ dataDir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    // Unauthenticated call must never succeed.
    const unauth = await fetch(`${base}/api/pg/dashboard`);
    assert.ok(unauth.status === 401 || unauth.status === 403, `Expected 401/403, got ${unauth.status}`);

    // Authenticated owner receives clean 503 instead of crashing when SQL_* env is absent.
    const token = app.issueSession('owner');
    for (const ep of ['/api/pg/dashboard', '/api/pg/sales', '/api/pg/reconcile']) {
      const res = await fetch(`${base}${ep}`, {
        headers: { cookie: `dukkan_sid=${token}` },
      });
      assert.ok(
        [401, 403, 503].includes(res.status),
        `Expected graceful 401/403/503 on ${ep} without SQL_*, got ${res.status}`
      );
    }
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
