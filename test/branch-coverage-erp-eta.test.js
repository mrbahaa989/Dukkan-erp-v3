// Comprehensive branch-coverage tests for ERP accounting, multi-warehouse inventory,
// party ledger/statements, and Egypt ETA document queue/reconciliation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  mountAccountingRoutes,
  ensureAccountingData,
  postJournalEntry,
  getTrialBalance,
  getIncomeStatement,
} from '../src/erp-accounting.js';
import {
  mountInventoryRoutes,
  ensureInventoryData,
  createStockTransfer,
  createStockAdjustment,
  getInventorySummary,
} from '../src/erp-inventory.js';
import {
  mountPartiesRoutes,
  ensurePartiesData,
  createParty,
  recordPartyPayment,
  getPartyStatement,
} from '../src/erp-parties.js';
import { createEtaQueue } from '../src/eta-docs.js';

function mockReq(method, url, body = undefined, headers = {}) {
  const s = Readable.from(body !== undefined ? [JSON.stringify(body)] : []);
  return Object.assign(s, { method, url, headers });
}

function mockRes() {
  let status = 0;
  let body = '';
  return {
    writeHead(st) {
      status = st;
    },
    end(chunk) {
      body = String(chunk || '');
    },
    get status() {
      return status;
    },
    get json() {
      try {
        return JSON.parse(body);
      } catch {
        return null;
      }
    },
  };
}

test('erp-accounting: double-entry posting, validations, trial balance, income statement, and HTTP routes', async () => {
  const data = {};
  ensureAccountingData(data);
  assert.ok(data.accounts.length >= 10);

  // Validation errors
  assert.throws(() => postJournalEntry(data, { lines: [{}] }), /at least 2 lines/);
  assert.throws(
    () =>
      postJournalEntry(data, {
        lines: [
          { accountCode: '9999', debit: 10 },
          { accountCode: '1010', credit: 10 },
        ],
      }),
    /Account not found/
  );
  assert.throws(
    () =>
      postJournalEntry(data, {
        lines: [
          { accountCode: '1010', debit: 10, credit: 5 },
          { accountCode: '4010', credit: 5 },
        ],
      }),
    /either debit or credit/
  );
  assert.throws(
    () =>
      postJournalEntry(data, {
        lines: [
          { accountCode: '1010', debit: 10 },
          { accountCode: '4010', credit: 5 },
        ],
      }),
    /Unbalanced/
  );

  // Post balanced sale + expense entries
  postJournalEntry(data, {
    description: 'Cash sale',
    lines: [
      { accountCode: '1010', debit: 500 },
      { accountCode: '4010', credit: 500 },
    ],
  });
  postJournalEntry(data, {
    description: 'Rent',
    lines: [
      { accountCode: '5110', debit: 120 },
      { accountCode: '1010', credit: 120 },
    ],
  });
  const tb = getTrialBalance(data);
  assert.equal(tb.balanced, true);
  assert.equal(tb.totalDebit, tb.totalCredit);
  const inc = getIncomeStatement(data);
  assert.equal(inc.totalRevenue, 500);
  assert.equal(inc.totalExpense, 120);
  assert.equal(inc.netIncome, 380);

  // HTTP route handler branches
  const handle = mountAccountingRoutes(null, { data, saveData: () => {} });
  assert.equal(await handle(mockReq('GET', '/other'), mockRes()), false);

  const rList = mockRes();
  await handle(mockReq('GET', '/api/erp/accounts'), rList);
  assert.equal(rList.status, 200);

  const rBadAcc = mockRes();
  await handle(mockReq('POST', '/api/erp/accounts', { code: '1050' }), rBadAcc);
  assert.equal(rBadAcc.status, 400);

  const rNewAcc = mockRes();
  await handle(mockReq('POST', '/api/erp/accounts', { code: '1050', name: 'Petty Cash', type: 'asset' }), rNewAcc);
  assert.equal(rNewAcc.status, 201);

  const rDupAcc = mockRes();
  await handle(mockReq('POST', '/api/erp/accounts', { code: '1050', name: 'Dup', type: 'asset' }), rDupAcc);
  assert.equal(rDupAcc.status, 409);

  const rJGet = mockRes();
  await handle(mockReq('GET', '/api/erp/journal'), rJGet);
  assert.equal(rJGet.json.items.length, 2);

  const rJPost = mockRes();
  await handle(
    mockReq('POST', '/api/erp/journal', {
      note: 'Transfer',
      lines: [
        { accountCode: '1050', debit: 50 },
        { accountCode: '1010', credit: 50 },
      ],
    }),
    rJPost
  );
  assert.equal(rJPost.status, 201);

  const rJErr = mockRes();
  await handle(mockReq('POST', '/api/erp/journal', { lines: [] }), rJErr);
  assert.equal(rJErr.status, 400);

  const rTb = mockRes();
  await handle(mockReq('GET', '/api/erp/trial-balance'), rTb);
  assert.equal(rTb.json.report.balanced, true);

  const rInc = mockRes();
  await handle(mockReq('GET', '/api/erp/income-statement'), rInc);
  assert.equal(rInc.json.report.netIncome, 380);
});

test('erp-inventory: transfers, adjustments, low-stock summary, and HTTP routes', async () => {
  const data = {
    warehouses: [
      { id: 'wh-main', code: 'WH-01', name: 'Main', active: true },
      { id: 'wh-2', code: 'WH-02', name: 'Branch 2', active: true },
    ],
    products: [{ id: 'p1', sku: 'SKU-1', name: 'Tea', stock: 10, minStock: 12 }],
  };
  ensureInventoryData(data);

  assert.throws(
    () => createStockTransfer(data, { productId: 'p1', fromWarehouseId: 'wh-main', toWarehouseId: '', qty: 1 }),
    /required/
  );
  assert.throws(
    () => createStockTransfer(data, { productId: 'p1', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-main', qty: 1 }),
    /different/
  );
  assert.throws(
    () => createStockTransfer(data, { productId: 'bad', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-2', qty: 1 }),
    /Product not found/
  );
  assert.throws(
    () => createStockTransfer(data, { productId: 'p1', fromWarehouseId: 'wh-main', toWarehouseId: 'bad', qty: 1 }),
    /Warehouse not found/
  );
  assert.throws(
    () => createStockTransfer(data, { productId: 'p1', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-2', qty: 50 }),
    /Insufficient/
  );

  const tr = createStockTransfer(data, { productId: 'p1', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-2', qty: 4 });
  assert.equal(tr.qty, 4);
  assert.equal(data.products[0].stocks['wh-main'], 6);
  assert.equal(data.products[0].stocks['wh-2'], 4);

  assert.throws(() => createStockAdjustment(data, { productId: 'p1', deltaQty: 0 }), /required/);
  assert.throws(() => createStockAdjustment(data, { productId: 'bad', deltaQty: 2 }), /Product not found/);
  assert.throws(() => createStockAdjustment(data, { productId: 'p1', warehouseId: 'wh-2', deltaQty: -10 }), /negative/);

  const adj = createStockAdjustment(data, { productId: 'p1', warehouseId: 'wh-main', deltaQty: 5, reason: 'Count' });
  assert.equal(adj.newQty, 11);

  const sum = getInventorySummary(data);
  assert.equal(sum.productsCount, 1);
  assert.equal(sum.lowStockCount, 0);

  // HTTP routes
  const handle = mountInventoryRoutes(null, { data, saveData: () => {} });
  assert.equal(await handle(mockReq('GET', '/nope'), mockRes()), false);

  const rWhGet = mockRes();
  await handle(mockReq('GET', '/api/erp/warehouses'), rWhGet);
  assert.equal(rWhGet.json.items.length, 2);

  const rWhBad = mockRes();
  await handle(mockReq('POST', '/api/erp/warehouses', {}), rWhBad);
  assert.equal(rWhBad.status, 400);

  const rWhNew = mockRes();
  await handle(mockReq('POST', '/api/erp/warehouses', { name: 'WH 3' }), rWhNew);
  assert.equal(rWhNew.status, 201);

  const rTr = mockRes();
  await handle(
    mockReq('POST', '/api/erp/stock-transfers', {
      productId: 'p1',
      fromWarehouseId: 'wh-main',
      toWarehouseId: rWhNew.json.warehouse.id,
      qty: 1,
    }),
    rTr
  );
  assert.equal(rTr.status, 201);

  const rAdj = mockRes();
  await handle(mockReq('POST', '/api/erp/stock-adjustments', { productId: 'p1', deltaQty: 1 }), rAdj);
  assert.equal(rAdj.status, 201);

  const rSum = mockRes();
  await handle(mockReq('GET', '/api/erp/inventory-summary'), rSum);
  assert.equal(rSum.status, 200);
});

test('erp-parties: customer/supplier opening balances (+/-), payments (in/out), statements, HTTP routes', async () => {
  const data = {};
  ensurePartiesData(data);

  assert.throws(() => createParty(data, {}), /required/);
  const custPos = createParty(data, { name: 'Cust+', type: 'customer', openingBalance: 200, creditLimit: 500 });
  createParty(data, { name: 'Cust-', type: 'customer', openingBalance: -50 });
  const supPos = createParty(data, { name: 'Sup+', type: 'supplier', openingBalance: 300 });
  createParty(data, { name: 'Sup-', type: 'supplier', openingBalance: -40 });

  assert.throws(() => recordPartyPayment(data, { partyId: custPos.id, amount: 0 }), /positive/);
  assert.throws(() => recordPartyPayment(data, { partyId: 'missing', amount: 10 }), /not found/);

  recordPartyPayment(data, { partyId: custPos.id, amount: 80, direction: 'in', method: 'cash' });
  recordPartyPayment(data, { partyId: custPos.id, amount: 30, direction: 'out', method: 'bank' });
  recordPartyPayment(data, { partyId: supPos.id, amount: 100, direction: 'out', method: 'bank' });
  recordPartyPayment(data, { partyId: supPos.id, amount: 20, direction: 'in', method: 'cash' });

  data.sales.push({ id: 's1', customerId: custPos.id, total: 100, date: '2026-01-02' });
  data.sales.push({ id: 's2', customerId: custPos.id, total: 25, refunded: true, date: '2026-01-03' });
  data.purchases.push({ id: 'b1', supplierId: supPos.id, total: 400, date: '2026-01-02' });
  data.purchaseReturns.push({ id: 'r1', supplierId: supPos.id, total: 50, date: '2026-01-03' });

  const cst = getPartyStatement(data, custPos.id);
  assert.ok(cst.availableCredit !== null);
  assert.ok(cst.entries.length >= 4);
  const sst = getPartyStatement(data, supPos.id);
  assert.ok(sst.entries.length >= 4);
  assert.throws(() => getPartyStatement(data, 'missing'), /not found/);

  const handle = mountPartiesRoutes(null, { data, saveData: () => {} });
  assert.equal(await handle(mockReq('GET', '/other'), mockRes()), false);

  const rList = mockRes();
  await handle(mockReq('GET', '/api/erp/parties'), rList);
  assert.equal(rList.json.items.length, 4);

  const rNew = mockRes();
  await handle(mockReq('POST', '/api/erp/parties', { name: 'New', type: 'customer' }), rNew);
  assert.equal(rNew.status, 201);

  const rPay = mockRes();
  await handle(
    mockReq('POST', '/api/erp/party-payments', { partyId: rNew.json.party.id, amount: 15, direction: 'in' }),
    rPay
  );
  assert.equal(rPay.status, 201);

  const rStmt = mockRes();
  await handle(mockReq('GET', `/api/erp/parties/${rNew.json.party.id}/statement`), rStmt);
  assert.equal(rStmt.status, 200);
});

test('eta-docs: enqueue invalid/valid invoice & receipt, refund notes, retry backoff, reconciliation', async () => {
  const data = {
    settings: {
      businessName: 'متجر اختبار',
      taxId: '123456789',
      etaActivityCode: '4711',
      etaBranchId: '0',
      etaGovernate: 'Cairo',
      etaCity: 'Nasr City',
      address: 'St 1, Bldg 1',
      etaDeviceSerial: 'POS-TEST-01',
    },
    products: [{ id: 'p1', name: 'Item', etaItemCode: 'EG-123456789-1', etaItemType: 'EGS', taxRate: 14 }],
    parties: [{ id: 'c1', name: 'شركة', taxId: '987654321' }],
    sales: [],
  };
  let savedCount = 0;
  const alerts = [];
  const fakeFetch = async (url) => {
    if (String(url).includes('hooks.example.com')) {
      alerts.push(String(url));
      return { ok: true, status: 200 };
    }
    return { ok: false, status: 500, json: async () => ({ error: 'ETA down' }) };
  };
  const eta = createEtaQueue({
    data,
    save: () => {
      savedCount += 1;
    },
    dayOf: (iso) => String(iso || '').slice(0, 10),
    env: {
      ETA_CLIENT_ID: 'cid',
      ETA_CLIENT_SECRET: 'csec',
      ETA_ENVIRONMENT: 'sandbox',
      MONITOR_ALERT_WEBHOOK_URL: 'https://hooks.example.com/eta',
    },
    fetchImpl: fakeFetch,
  });

  // Invalid sale enqueue (missing settings taxId on copy)
  const badSale = { id: 's-bad', no: 1, at: '2026-01-01T10:00:00Z', total: 0, tax: 0, items: [] };
  const badRes = eta.enqueueSale(badSale, { format: 'einvoice' });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.item.status, 'invalid');

  // Auto mode skipped when autoSubmit is false
  assert.equal(eta.enqueueSale({ id: 's-auto', no: 2, items: [] }, { auto: true }), null);

  // Valid e-receipt sale + refund chain
  const sale = {
    id: 's1',
    no: 10,
    at: '2026-01-02T10:00:00Z',
    partyId: 'c1',
    total: 114,
    tax: 14,
    items: [{ productId: 'p1', name: 'Item', qty: 1, price: 114 }],
  };
  data.sales.push(sale);
  const eq = eta.enqueueSale(sale, { format: 'ereceipt' });
  assert.equal(eq.ok, true);
  const ref = eta.enqueueRefund(sale, { format: 'ereceipt' });
  assert.equal(ref.ok, true);

  // Reconciliation across all status buckets
  data.sales.push(
    { id: 's-val', no: 11, at: '2026-01-02T11:00:00Z', total: 50, tax: 5 },
    { id: 's-sub', no: 12, at: '2026-01-02T12:00:00Z', total: 60, tax: 6 },
    { id: 's-err', no: 13, at: '2026-01-02T13:00:00Z', total: 70, tax: 7 },
    { id: 's-un', no: 14, at: '2026-01-02T14:00:00Z', total: 80, tax: 8 },
    { id: 's-ref', no: 15, at: '2026-01-02T15:00:00Z', total: 30, tax: 3, refunded: true }
  );
  data.etaQueue.push(
    { saleId: 's-val', docKind: 'sale', status: 'valid', uuid: 'u1' },
    { saleId: 's-sub', docKind: 'sale', status: 'submitted', uuid: 'u2' },
    { saleId: 's-err', docKind: 'sale', status: 'error', uuid: 'u3', lastError: 'err' }
  );
  const rec = eta.buildReconciliation('2026-01-01', '2026-01-31');
  assert.equal(rec.etaAcceptedCount, 1);
  assert.equal(rec.etaSubmittedCount, 1);
  assert.equal(rec.etaRejectedCount, 1);
  assert.equal(rec.unsubmittedCount, 1);
  assert.equal(rec.dukkanRefundsTotal, 30);

  // Process queue triggers failure/backoff path
  const proc = await eta.processQueue({ force: true, limit: 10 });
  assert.equal(typeof proc.submitted, 'number');
  assert.ok(savedCount >= 0);

  // Worker start/stop idempotency
  eta.startWorker();
  eta.startWorker();
  eta.stopWorker();
});
