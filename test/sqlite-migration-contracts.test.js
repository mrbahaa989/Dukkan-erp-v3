import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createStore, sqliteAvailable } from '../src/store.js';
import { writeSnapshot, verifySnapshot } from '../src/backups-helper.js';
import { summarizeSnapshotTotals, reconcileTotals } from '../src/pg-reconcile.js';

const execFileAsync = promisify(execFile);

function makeSampleState() {
  return {
    meta: { secret: 'test-secret-key-for-contracts-0123456789' },
    admin: { user: 'owner', passHash: 'scrypt:dummy' },
    products: [
      { id: 'p1', name: 'شاي أخضر', price: 45, cost: 30, stock: 12 },
      { id: 'p2', name: 'قهوة عربية', price: 120, cost: 85, stock: 5 },
    ],
    batches: [{ id: 'b1', productId: 'p1', qty: 12, expiry: '2027-06-01' }],
    parties: [{ id: 'c1', name: 'عميل نقدي', type: 'customer', phone: '01011112222' }],
    users: [{ id: 'u1', name: 'كاشير 1', role: 'cashier' }],
    sales: [
      { id: 's1', no: 1, at: '2027-01-01T10:00:00.000Z', warehouseId: 'w1', total: 165, tax: 20.26 },
      { id: 's2', no: 2, at: '2027-01-01T12:00:00.000Z', warehouseId: 'w2', total: 45, tax: 5.53, refunded: true },
    ],
    expenses: [{ id: 'e1', amount: 15.5, category: 'كهرباء' }],
    deals: [{ id: 'd1', title: 'صفقة اختبار' }],
    quotes: [{ id: 'q1', total: 500 }],
    consents: [{ id: 'co1', channel: 'whatsapp' }],
    tasks: [{ id: 't1', title: 'متابعة' }],
    campaigns: [{ id: 'ca1', name: 'حملة' }],
    loyaltyEntries: [{ id: 'l1', points: 10 }],
  };
}

test(
  'SQLite persisted snapshot preserves parity with PG schema contract and reconciliation totals',
  { skip: !sqliteAvailable },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-parity-'));
    const store = createStore(dir, { backend: 'sqlite' });
    try {
      assert.equal(store.kind, 'sqlite');
      assert.equal(store.schemaVersion(), 2);

      const sample = makeSampleState();
      store.save(sample, { exact: true });

      const reloaded = store.load();
      const expectedTotals = summarizeSnapshotTotals(sample);
      const actualTotals = summarizeSnapshotTotals(reloaded);
      const check = reconcileTotals(expectedTotals, actualTotals);
      assert.equal(check.ok, true, `Unexpected drift: ${JSON.stringify(check.mismatches)}`);

      // Verify all declared core PG tables have matching collection/state keys
      const schemaSrc = fs.readFileSync(path.resolve('src/db/schema.ts'), 'utf8');
      const pgTables = [...schemaSrc.matchAll(/export const (\w+) = pgTable\(/g)].map((m) => m[1]);
      assert.equal(pgTables.length, 18);
      for (const key of [
        'products',
        'batches',
        'parties',
        'users',
        'sales',
        'expenses',
        'deals',
        'quotes',
        'consents',
        'tasks',
        'campaigns',
        'loyaltyEntries',
      ]) {
        assert.ok(Array.isArray(reloaded[key]), `Missing array collection in SQLite state: ${key}`);
        assert.equal(store.countCollection(key), sample[key].length);
      }

      // Verify indexed collection query helpers
      const daySales = store.querySalesByDay('2027-01-01');
      assert.equal(daySales.length, 2);
      const whSales = store.querySalesByDay('2027-01-01', { warehouseId: 'w1' });
      assert.equal(whSales.length, 1);
      assert.equal(whSales[0].id, 's1');
      const page = store.queryCollectionPage('products', { limit: 1, offset: 0, order: 'asc' });
      assert.equal(page.length, 1);
      assert.equal(page[0].id, 'p1');
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test(
  'SQLite snapshotTo passes PRAGMA integrity_check and JSON backup/restore round-trip matches',
  { skip: !sqliteAvailable },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-backup-'));
    const backupDir = path.join(dir, 'backups');
    const snapDb = path.join(dir, 'snapshot.db');
    const restoreDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-restore-'));
    const store = createStore(dir, { backend: 'sqlite' });
    try {
      const sample = makeSampleState();
      store.save(sample, { exact: true });

      // Live SQLite integrity check
      const liveIntegrity = store.integrity();
      assert.equal(liveIntegrity.ok, true, `Live integrity failed: ${liveIntegrity.detail}`);

      // VACUUM INTO snapshot integrity
      store.snapshotTo(snapDb);
      assert.ok(fs.existsSync(snapDb));
      const snapCopyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-snapcheck-'));
      try {
        fs.copyFileSync(snapDb, path.join(snapCopyDir, 'dukkan.db'));
        const snapStore = createStore(snapCopyDir, { backend: 'sqlite' });
        try {
          const snapIntegrity = snapStore.integrity();
          assert.equal(snapIntegrity.ok, true, `Snapshot integrity failed: ${snapIntegrity.detail}`);
          const snapState = snapStore.load();
          assert.equal(reconcileTotals(summarizeSnapshotTotals(sample), summarizeSnapshotTotals(snapState)).ok, true);
        } finally {
          snapStore.close();
        }
      } finally {
        fs.rmSync(snapCopyDir, { recursive: true, force: true });
      }

      // Verified JSON snapshot write + verify + restore into fresh SQLite store
      const loaded = store.load();
      const snapName = writeSnapshot(backupDir, loaded, 'manual');
      const verified = verifySnapshot(backupDir, snapName);
      assert.equal(verified.ok, true, verified.error);
      assert.equal(verified.verifiedManifest, true);

      const restoredStore = createStore(restoreDir, { backend: 'sqlite' });
      try {
        restoredStore.save(verified.data, { exact: true });
        const restoredState = restoredStore.load();
        assert.equal(restoredStore.integrity().ok, true);
        assert.equal(reconcileTotals(summarizeSnapshotTotals(sample), summarizeSnapshotTotals(restoredState)).ok, true);
        assert.deepEqual(restoredState.products, sample.products);
        assert.deepEqual(restoredState.sales, sample.sales);
      } finally {
        restoredStore.close();
      }
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(restoreDir, { recursive: true, force: true });
    }
  }
);

test(
  'SQLite legacy dukkan.json migration is idempotent and preserves the migrated archive',
  { skip: !sqliteAvailable },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-migrate-'));
    const legacyPath = path.join(dir, 'dukkan.json');
    const sample = makeSampleState();
    fs.writeFileSync(legacyPath, JSON.stringify(sample));

    const store1 = createStore(dir, { backend: 'sqlite' });
    try {
      const first = store1.load();
      assert.equal(first.products.length, sample.products.length);
      assert.equal(first.sales.length, sample.sales.length);
      assert.equal(fs.existsSync(legacyPath), false, 'dukkan.json must be renamed after verified migration');
      const migratedFiles = fs.readdirSync(dir).filter((f) => f.startsWith('dukkan.json.migrated-'));
      assert.equal(migratedFiles.length, 1, 'Original dukkan.json must be preserved as .migrated-*');
    } finally {
      store1.close();
    }

    // Re-dropping legacy JSON next to populated SQLite DB must NOT duplicate rows or overwrite SQLite state
    fs.writeFileSync(legacyPath, JSON.stringify(sample));
    const store2 = createStore(dir, { backend: 'sqlite' });
    try {
      const second = store2.load();
      assert.equal(store2.countCollection('products'), sample.products.length);
      assert.equal(store2.countCollection('sales'), sample.sales.length);
      assert.equal(reconcileTotals(summarizeSnapshotTotals(sample), summarizeSnapshotTotals(second)).ok, true);
      const third = store2.load();
      assert.equal(third.products.length, sample.products.length);
      assert.equal(third.sales.length, sample.sales.length);
    } finally {
      store2.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test(
  'SQLite exclusive locking blocks a second process from opening the same data directory',
  { skip: !sqliteAvailable },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sqlite-lock-'));
    const store = createStore(dir, { backend: 'sqlite' });
    try {
      // Write a row so SQLite acquires the exclusive write lock
      store.save(makeSampleState(), { exact: true });

      const script = `
      import { createStore } from './src/store.js';
      try {
        const s = createStore(process.argv[1], { backend: 'sqlite' });
        s.save({ lockProbe: Date.now() }, { exact: true });
        s.close();
        process.exit(0);
      } catch (err) {
        console.error(err.message);
        process.exit(42);
      }
    `;
      let exitCode = 0;
      let stderr = '';
      try {
        await execFileAsync(process.execPath, ['--input-type=module', '-e', script, dir], {
          cwd: process.cwd(),
          timeout: 15000,
        });
      } catch (err) {
        exitCode = err.code ?? 1;
        stderr = String(err.stderr || err.message || '');
      }
      assert.equal(
        exitCode,
        42,
        `Expected second writer process to fail with lock error, got exit ${exitCode} (${stderr})`
      );
      assert.match(stderr, /مفتوحة من عملية أخرى|another process|locked|busy/i);
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
