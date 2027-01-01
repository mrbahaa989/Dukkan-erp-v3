// Purchases, purchase returns, expenses, equity movements, and stock count/opening journal postings for Dukkan "books".
import crypto from 'node:crypto';
import { round2 as r2, round3 as r3, toMinor, fromMinor, roundHalfUp } from './money.js';
import { checkPeriodLock } from './command-center.js';
import { getWarehouseStock } from './warehouses.js';

const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export function createBooksPurchasesAndOps({
  data,
  CODES,
  ensure,
  acc,
  partyOf,
  cashAcc,
  nextSeq,
  product,
  move,
  upsertBatch,
  post,
  ledger,
  recordAudit,
  clean,
  normDigits,
  dayOf,
  fail,
}) {
  function normBillItems(items) {
    const out = [];
    for (const it of Array.isArray(items) ? items : []) {
      const pr = product(it.productId);
      const qty = r3(normDigits(it.qty));
      if (!pr || !(qty > 0)) throw fail(400, 'صنف أو كمية غير صحيحة');
      const cost = it.cost != null && String(it.cost).trim() !== '' ? Math.max(0, r2(normDigits(it.cost))) : pr.cost;
      out.push({
        productId: pr.id,
        name: pr.name,
        qty,
        cost,
        total: r2(qty * cost),
        returned: 0,
        batchNo: clean(it.batchNo, 60),
        expiryDate: clean(it.expiryDate, 30) || null,
      });
    }
    if (!out.length) throw fail(400, 'ضيف صنف واحد على الأقل');
    return out;
  }

  function newBill(b, by, status) {
    ensure();
    const items = normBillItems(b.items);
    const supplier = b.supplierId ? partyOf(b.supplierId) : null;
    if (b.supplierId && (!supplier || supplier.type !== 'supplier')) throw fail(400, 'المورد غير موجود');
    const subtotalMinor = items.reduce((s, i) => s + toMinor(i.total), 0);
    const subtotal = fromMinor(subtotalMinor);
    const taxEnabled = Boolean(b.taxEnabled);
    const rawRate =
      b.taxRate != null && String(b.taxRate).trim() !== '' ? normDigits(b.taxRate) : n(data.settings.taxRate, 14);
    const taxRate = taxEnabled ? Math.min(100, Math.max(0, r2(rawRate))) : 0;
    const taxMinor = taxEnabled ? roundHalfUp((subtotalMinor * taxRate) / 100) : 0;
    const taxAmount = fromMinor(taxMinor);
    const total = fromMinor(subtotalMinor + taxMinor);
    const method = b.method === 'bank' || b.method === 'card' || b.method === 'wallet' ? 'bank' : 'cash';
    return {
      id: crypto.randomUUID(),
      no: nextSeq(status === 'ordered' ? 'po' : 'bill'),
      kind: status === 'ordered' ? 'order' : 'bill',
      status: status === 'ordered' ? 'ordered' : 'pending',
      supplierId: supplier?.id || null,
      supplierName: supplier?.name || clean(b.supplier, 80) || '',
      ref: clean(b.ref, 40),
      items,
      subtotal,
      taxEnabled,
      taxRate,
      taxAmount,
      total,
      paid: 0,
      method,
      note: clean(b.note, 300),
      warehouseId: b.warehouseId || null,
      expectedAt: clean(b.expectedAt, 10) || null,
      createdAt: new Date().toISOString(),
      receivedAt: null,
      by,
      returns: [],
    };
  }

  function receiveBill(bill, by, opts = {}) {
    if (bill.status === 'received') throw fail(409, 'تم الاستلام قبل كده');
    const effectiveAt = opts.at || new Date().toISOString();
    const lockErr = checkPeriodLock(data, effectiveAt, dayOf);
    if (lockErr) throw fail(lockErr.status, lockErr.error, { code: lockErr.code });
    const supplier = bill.supplierId ? partyOf(bill.supplierId) : null;
    const total = r2(bill.total);
    const taxAmount = bill.taxEnabled ? r2(bill.taxAmount || 0) : 0;
    const subtotal = bill.subtotal != null ? r2(bill.subtotal) : fromMinor(toMinor(total) - toMinor(taxAmount));
    const paidRaw = opts.paid !== undefined ? opts.paid : (bill._paidInput ?? 0);
    if ('_paidInput' in bill) delete bill._paidInput;
    if (opts.method)
      bill.method = opts.method === 'bank' || opts.method === 'card' || opts.method === 'wallet' ? 'bank' : 'cash';
    if (opts.ref) bill.ref = clean(opts.ref, 40);
    const paid = supplier ? Math.min(total, Math.max(0, r2(normDigits(paidRaw)))) : total;
    const credit = fromMinor(toMinor(total) - toMinor(paid));
    let negStockVarianceMinor = 0;
    for (const it of bill.items) {
      const pr = product(it.productId);
      if (!pr) throw fail(400, 'صنف محذوف: ' + it.name);
      const oldCost = n(pr.cost);
      const oldStock = n(pr.stock);
      if (oldStock < 0) {
        const coveredQty = Math.min(Math.abs(oldStock), it.qty);
        negStockVarianceMinor += roundHalfUp(coveredQty * (it.cost - oldCost) * 100);
      }
      const before = Math.max(0, oldStock);
      pr.cost = before + it.qty > 0 ? r2((before * oldCost + it.qty * it.cost) / (before + it.qty)) : it.cost;
      move(pr, 'purchase', it.qty, {
        cost: it.cost,
        note: bill.supplierName,
        ref: 'B-' + bill.no,
        by,
        warehouseId: bill.warehouseId || '',
      });
      if (it.batchNo || it.expiryDate)
        upsertBatch(data, {
          productId: pr.id,
          batchNo: it.batchNo || `RCV-B${bill.no}`,
          expiryDate: it.expiryDate,
          qty: it.qty,
          warehouseId: bill.warehouseId,
          actor: by,
        });
    }
    bill.status = 'received';
    bill.kind = 'bill';
    bill.receivedAt = effectiveAt;
    bill.paid = paid;
    if (!bill.billNo) bill.billNo = bill.no;
    /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
    const lines = [{ accountCode: CODES.INV, debit: subtotal }];
    if (taxAmount > 0) lines.push({ accountCode: CODES.TAX_INPUT, debit: taxAmount });
    if (paid > 0) lines.push({ accountCode: cashAcc(bill.method), credit: paid });
    if (credit > 0) lines.push({ accountCode: CODES.AP, credit: credit });
    if (negStockVarianceMinor > 0) {
      const v = fromMinor(negStockVarianceMinor);
      lines.push({ accountCode: CODES.COGS, debit: v });
      lines.push({ accountCode: CODES.INV, credit: v });
    } else if (negStockVarianceMinor < 0) {
      const v = fromMinor(Math.abs(negStockVarianceMinor));
      lines.push({ accountCode: CODES.INV, debit: v });
      lines.push({ accountCode: CODES.COGS, credit: v });
    }
    const j = post({
      ref: 'bill:' + bill.id,
      type: 'purchase',
      memo: 'فاتورة شراء #' + bill.no + (bill.supplierName ? ' — ' + bill.supplierName : ''),
      docNo: bill.no,
      partyId: supplier?.id || null,
      by,
      at: effectiveAt,
      lines,
    });
    if (supplier) {
      ledger(supplier, 'debit', total, {
        ref: 'B-' + bill.no,
        note: 'فاتورة شراء' + (bill.ref ? ' ' + bill.ref : ''),
        by,
        at: effectiveAt,
        journalNo: j?.no,
      });
      if (paid > 0) {
        const e = ledger(supplier, 'payment', -paid, {
          ref: 'B-' + bill.no,
          note: 'دفعة عند الاستلام',
          by,
          at: effectiveAt,
          journalNo: j?.no,
        });
        e.method = bill.method;
      }
    }
    recordAudit(data, {
      action: 'purchase.receive',
      entity: 'purchase',
      entityId: bill.id,
      actor: by,
      after: { no: bill.no, subtotal, taxAmount, total, paid, supplier: bill.supplierName },
    });
    return bill;
  }

  function purchaseReturn(billId, b, by) {
    const bill = data.purchaseBills.find((x) => x.id === billId);
    if (!bill || bill.status !== 'received') throw fail(404, 'فاتورة الشراء غير موجودة أو لم تُستلم');
    const effectiveAt = b.at || new Date().toISOString();
    const lockErr = checkPeriodLock(data, effectiveAt, dayOf);
    if (lockErr) throw fail(lockErr.status, lockErr.error, { code: lockErr.code });
    const lines = [];
    let netMinor = 0;
    for (const it of Array.isArray(b.items) ? b.items : []) {
      const bi = bill.items.find((x) => x.productId === it.productId);
      const qty = r3(normDigits(it.qty));
      if (!bi || !(qty > 0)) continue;
      if (qty > r3(bi.qty - bi.returned) + 0.0005) throw fail(400, `كمية المرتجع أكبر من المتاح للصنف ${bi.name}`);
      const pr = product(bi.productId);
      const availStock =
        pr && bill.warehouseId && pr.stocks && typeof pr.stocks === 'object'
          ? getWarehouseStock(pr, bill.warehouseId)
          : pr
            ? pr.stock
            : 0;
      if (pr && !data.settings.allowNegative && availStock < qty)
        throw fail(400, `الرصيد الحالي للصنف ${bi.name} أقل من كمية المرتجع`);
      lines.push({ bi, pr, qty });
      netMinor += roundHalfUp(qty * bi.cost * 100);
    }
    if (!lines.length) throw fail(400, 'اختر أصناف المرتجع');
    const taxRate = bill.taxEnabled ? n(bill.taxRate, 0) : 0;
    const taxReturnMinor = taxRate > 0 ? roundHalfUp((netMinor * taxRate) / 100) : 0;
    const amount = fromMinor(netMinor + taxReturnMinor);
    const taxReturn = fromMinor(taxReturnMinor);
    const supplier = bill.supplierId ? partyOf(bill.supplierId) : null;
    const mode = supplier && b.mode !== 'cash' ? 'credit' : 'cash';
    const method = b.method === 'bank' ? 'bank' : 'cash';
    let invValueMinor = 0;
    for (const { bi, pr, qty } of lines) {
      bi.returned = r3(bi.returned + qty);
      invValueMinor += roundHalfUp(qty * (pr ? pr.cost : bi.cost) * 100);
      if (pr)
        move(pr, 'purchase_return', -qty, {
          cost: bi.cost,
          ref: 'B-' + bill.no,
          by,
          warehouseId: bill.warehouseId || '',
        });
    }
    const invValue = fromMinor(invValueMinor);
    const variance = fromMinor(netMinor - invValueMinor);
    const rid = crypto.randomUUID();
    /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
    const jl = [
      mode === 'credit' ? { accountCode: CODES.AP, debit: amount } : { accountCode: cashAcc(method), debit: amount },
      { accountCode: CODES.INV, credit: invValue },
    ];
    if (taxReturn > 0) jl.push({ accountCode: CODES.TAX_INPUT, credit: taxReturn });
    if (variance > 0) jl.push({ accountCode: CODES.SHRINK, credit: variance });
    else if (variance < 0) jl.push({ accountCode: CODES.SHRINK, debit: -variance });
    const j = post({
      ref: 'billret:' + rid,
      type: 'purchase.return',
      memo: 'مرتجع مشتريات على فاتورة #' + bill.no,
      docNo: bill.no,
      partyId: supplier?.id || null,
      by,
      at: effectiveAt,
      lines: jl,
    });
    if (supplier && mode === 'credit')
      ledger(supplier, 'return', -amount, {
        ref: 'B-' + bill.no,
        note: 'مرتجع مشتريات',
        by,
        at: effectiveAt,
        journalNo: j?.no,
      });
    bill.returns.push({
      id: rid,
      at: effectiveAt,
      amount,
      taxReturn,
      mode,
      items: lines.map((l) => ({ productId: l.bi.productId, qty: l.qty })),
    });
    recordAudit(data, {
      action: 'purchase.return',
      entity: 'purchase',
      entityId: bill.id,
      actor: by,
      after: { amount, taxReturn, mode },
    });
    return bill;
  }

  function addExpense(b, by) {
    ensure();
    const a = acc(b.category);
    if (!a || a.type !== 'expense' || a.code === CODES.COGS) throw fail(400, 'اختر بند مصروف صحيح');
    const amount = r2(normDigits(b.amount));
    if (!(amount > 0)) throw fail(400, 'المبلغ لازم يكون أكبر من صفر');
    const method = b.method === 'bank' ? 'bank' : 'cash';
    const ex = {
      id: crypto.randomUUID(),
      no: nextSeq('expense'),
      category: a.code,
      categoryName: a.name,
      amount,
      method,
      payee: clean(b.payee, 80),
      note: clean(b.note, 200),
      at: b.at ? new Date(b.at).toISOString() : new Date().toISOString(),
      by,
      voided: false,
    };
    const j = post({
      ref: 'exp:' + ex.id,
      type: 'expense',
      memo: `مصروف: ${a.name}${ex.payee ? ' — ' + ex.payee : ''}`,
      docNo: ex.no,
      by,
      at: ex.at,
      lines: [
        { accountCode: a.code, debit: amount },
        { accountCode: cashAcc(method), credit: amount },
      ],
    });
    ex.journalNo = j?.no;
    data.expenses.unshift(ex);
    recordAudit(data, {
      action: 'expense.create',
      entity: 'expense',
      entityId: ex.id,
      actor: by,
      after: { amount, category: a.code },
    });
    return ex;
  }

  function voidExpense(id, by, at = null) {
    const ex = data.expenses.find((x) => x.id === id);
    if (!ex) throw fail(404, 'غير موجود');
    if (ex.voided) throw fail(409, 'ملغي بالفعل');
    const effectiveAt = at || new Date().toISOString();
    post({
      ref: 'expvoid:' + ex.id,
      type: 'expense.void',
      memo: 'إلغاء مصروف #' + ex.no,
      docNo: ex.no,
      by,
      at: effectiveAt,
      lines: [
        { accountCode: cashAcc(ex.method), debit: ex.amount },
        { accountCode: ex.category, credit: ex.amount },
      ],
    });
    ex.voided = true;
    ex.voidedAt = effectiveAt;
    recordAudit(data, {
      action: 'expense.void',
      entity: 'expense',
      entityId: ex.id,
      actor: by,
      after: { amount: ex.amount },
    });
    return ex;
  }

  function equity(b, by) {
    const amount = r2(normDigits(b.amount));
    if (!(amount > 0)) throw fail(400, 'المبلغ لازم يكون أكبر من صفر');
    const method = b.method === 'bank' ? 'bank' : 'cash';
    const isDraw = b.kind === 'draw';
    if (!isDraw && b.kind !== 'capital') throw fail(400, 'نوع غير صحيح');
    const at = b.at ? new Date(b.at).toISOString() : undefined;
    return post({
      type: isDraw ? 'equity.draw' : 'equity.capital',
      memo: (isDraw ? 'مسحوبات المالك' : 'إضافة رأس مال') + (b.note ? ' — ' + clean(b.note, 100) : ''),
      by,
      at,
      lines: isDraw
        ? [
            { accountCode: CODES.DRAW, debit: amount },
            { accountCode: cashAcc(method), credit: amount },
          ]
        : [
            { accountCode: cashAcc(method), debit: amount },
            { accountCode: CODES.CAPITAL, credit: amount },
          ],
    });
  }

  function postStockCount(refId, diffValue, by) {
    const v = r2(diffValue);
    if (!v) return null;
    return post({
      ref: 'count:' + refId + ':' + crypto.randomUUID().slice(0, 8),
      type: 'stock.count',
      memo: v > 0 ? 'زيادة جرد' : 'عجز جرد',
      by,
      lines:
        v > 0
          ? [
              { accountCode: CODES.INV, debit: v },
              { accountCode: CODES.SHRINK, credit: v },
            ]
          : [
              { accountCode: CODES.SHRINK, debit: -v },
              { accountCode: CODES.INV, credit: -v },
            ],
    });
  }

  function postOpeningStock(pr, qty, by) {
    const v = r2(qty * pr.cost);
    if (v <= 0) return null;
    return post({
      ref: 'open-stock:' + pr.id + ':' + crypto.randomUUID().slice(0, 8),
      type: 'stock.opening',
      memo: 'مخزون افتتاحي — ' + pr.name,
      by,
      lines: [
        { accountCode: CODES.INV, debit: v },
        { accountCode: CODES.CAPITAL, credit: v },
      ],
    });
  }

  return {
    normBillItems,
    newBill,
    receiveBill,
    purchaseReturn,
    addExpense,
    voidExpense,
    equity,
    postStockCount,
    postOpeningStock,
  };
}
