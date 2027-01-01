// Field Sales Rep returns (good / damaged / expired with optional owner approval)
// and road expenses. Extracted from src/field-reps.js for modularity.
import crypto from 'node:crypto';
import { CODES } from './books.js';
import { recordAudit } from './audit-shifts.js';
import { round2 as r2, fromMinor, multiplyToMinor, PIASTER_SCALE } from './money.js';

export function createRepReturns({
  ensureFieldReps,
  getRepById,
  assertCustomerAssignedToRep,
  normalizeLineWithUnit,
  pushRepAlert,
  nextSeq,
  recordStockMove,
  clean,
  fail,
  EXPENSE_KINDS,
}) {
  /** @param {any} data @param {any} rec @param {any} rep @param {{ books?: any, actor?: string }} [opts] */
  function applyApprovedRepReturn(data, rec, rep, { books = null, actor = 'owner' } = {}) {
    const isDamaged = rec.condition === 'damaged' || rec.condition === 'expired';
    const targetWhId = isDamaged && rep.separateDamaged ? rep.damagedWarehouseId : rep.vanWarehouseId;
    const moveType = isDamaged && rep.separateDamaged ? 'rep_return_damaged' : 'rep_return_good';
    let totalCost = 0;

    for (const line of rec.items) {
      const prod = (data.products || []).find((p) => p.id === line.productId);
      if (!prod) continue;
      recordStockMove(data, {
        product: prod,
        warehouseId: targetWhId,
        type: moveType,
        qtyDelta: line.qtyInBase,
        note: `مرتجع عميل #${rec.no} (${rec.condition === 'expired' ? 'منتهي' : rec.condition === 'damaged' ? 'تالف' : 'سليم'})`,
        ref: `RET-${rec.no}`,
        by: actor,
        repId: rep.id,
        unit: line.unit,
        unitFactor: line.unitFactor,
        qtyInUnit: line.qty,
      });
      totalCost = r2(totalCost + fromMinor(multiplyToMinor(line.qtyInBase, line.baseCost, PIASTER_SCALE)));
    }

    if (books && rec.total > 0) {
      const creditAcc = rec.refundMethod === 'credit' && rec.partyId ? CODES.AR : CODES.CASH;
      const jLines = [
        { accountCode: CODES.RETURNS, debit: rec.total },
        { accountCode: creditAcc, credit: rec.total },
      ];
      if (totalCost > 0 && !isDamaged) {
        jLines.push({ accountCode: CODES.INV, debit: totalCost });
        jLines.push({ accountCode: CODES.COGS, credit: totalCost });
      }
      const j = books.post({
        ref: `rep-return:${rec.id}`,
        type: 'rep.return',
        memo: `مرتجع مندوب #${rec.no} (${rep.name})`,
        partyId: rec.partyId || null,
        by: actor,
        lines: jLines,
      });
      if (j && rec.refundMethod === 'credit' && rec.partyId) {
        const party = (data.parties || []).find((p) => p.id === rec.partyId);
        if (party) {
          party.balance = r2((Number(party.balance) || 0) - rec.total);
          data.ledgerEntries.unshift({
            id: crypto.randomUUID(),
            partyId: party.id,
            kind: 'return',
            amount: rec.total,
            delta: -rec.total,
            balanceAfter: party.balance,
            ref: `RET-${rec.no}`,
            note: `مرتجع بواسطة ${rep.name}`,
            by: actor,
            at: new Date().toISOString(),
            journalNo: j.no,
            repId: rep.id,
          });
        }
      }
    }
  }

  function recordRepReturn(
    data,
    {
      repId,
      partyId = null,
      items = [],
      condition = 'good',
      refundMethod = 'cash',
      note = '',
      clientId = null,
      books = null,
      actor = 'rep',
      isOwner = false,
    }
  ) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود');
    if (clientId) {
      const dup = data.repReturns.find((r) => r.clientId === clientId);
      if (dup) return { repReturn: dup, duplicate: true };
    }
    /** @type {any} */
    let party = null;
    if (partyId) {
      party = isOwner
        ? (data.parties || []).find((x) => x.id === partyId && x.type === 'customer')
        : assertCustomerAssignedToRep(data, rep, partyId);
      if (!party) throw fail(404, 'العميل غير موجود');
    }
    if (!Array.isArray(items) || !items.length) throw fail(400, 'أضف صنفًا واحدًا على الأقل للمرتجع');
    const cond = ['good', 'damaged', 'expired'].includes(condition) ? condition : 'good';
    const rMethod = ['cash', 'credit'].includes(refundMethod) ? refundMethod : 'cash';
    if (rMethod === 'credit' && !party) throw fail(400, 'رد القيمة لرصيد العميل يتطلب اختيار عميل');

    const normalized = [];
    for (const raw of items) {
      const prod = (data.products || []).find((p) => p.id === raw.productId);
      if (!prod) throw fail(400, 'صنف غير موجود');
      normalized.push(normalizeLineWithUnit(prod, raw));
    }
    const totalMinor = normalized.reduce((a, l) => a + multiplyToMinor(l.qty, l.price, PIASTER_SCALE), 0);
    const total = fromMinor(totalMinor);
    const isDamaged = cond === 'damaged' || cond === 'expired';
    const needsApproval = !isOwner && isDamaged && Boolean(rep.requireOwnerApprovalForDamaged);

    const rec = {
      id: crypto.randomUUID(),
      no: nextSeq(data, 'rep_ret', data.repReturns.length),
      repId: rep.id,
      repName: rep.name,
      partyId: party?.id || null,
      partyName: party?.name || '',
      items: normalized,
      total,
      condition: cond,
      refundMethod: rMethod,
      status: needsApproval ? 'pending_approval' : 'approved',
      note: clean(note, 240),
      clientId: clientId || null,
      repSettlementId: null,
      createdBy: clean(actor, 60),
      createdAt: new Date().toISOString(),
      reviewedBy: needsApproval ? null : clean(actor, 60),
      reviewedAt: needsApproval ? null : new Date().toISOString(),
    };
    data.repReturns.unshift(rec);

    if (needsApproval) {
      pushRepAlert(data, {
        repId: rep.id,
        repName: rep.name,
        kind: 'damaged_return',
        severity: 'warn',
        message: `مرتجع ${cond === 'expired' ? 'منتهي الصلاحية' : 'تالف'} #${rec.no} من ${rep.name} بانتظار موافقتك (${total})`,
        refId: rec.id,
      });
    } else {
      applyApprovedRepReturn(data, rec, rep, { books, actor });
    }
    recordAudit(data, {
      action: 'rep.return.create',
      entity: 'repReturn',
      entityId: rec.id,
      actor,
      after: { no: rec.no, condition: cond, total, status: rec.status },
    });
    return { repReturn: rec };
  }

  function approveRepReturn(data, { returnId, books = null, actor = 'owner' }) {
    ensureFieldReps(data);
    const rec = data.repReturns.find((r) => r.id === returnId);
    if (!rec) throw fail(404, 'المرتجع غير موجود');
    if (rec.status !== 'pending_approval') throw fail(409, 'تمت معالجة هذا المرتجع مسبقًا');
    const rep = getRepById(data, rec.repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');
    rec.status = 'approved';
    rec.reviewedBy = clean(actor, 60);
    rec.reviewedAt = new Date().toISOString();
    applyApprovedRepReturn(data, rec, rep, { books, actor });
    recordAudit(data, {
      action: 'rep.return.approve',
      entity: 'repReturn',
      entityId: rec.id,
      actor,
      after: { no: rec.no, condition: rec.condition, total: rec.total },
    });
    return { repReturn: rec };
  }

  function rejectRepReturn(data, { returnId, reason = '', actor = 'owner' }) {
    ensureFieldReps(data);
    const rec = data.repReturns.find((r) => r.id === returnId);
    if (!rec) throw fail(404, 'المرتجع غير موجود');
    if (rec.status !== 'pending_approval') throw fail(409, 'تمت معالجة هذا المرتجع مسبقًا');
    rec.status = 'rejected';
    rec.rejectReason = clean(reason, 200);
    rec.reviewedBy = clean(actor, 60);
    rec.reviewedAt = new Date().toISOString();
    recordAudit(data, {
      action: 'rep.return.reject',
      entity: 'repReturn',
      entityId: rec.id,
      actor,
      after: { no: rec.no, reason: rec.rejectReason },
    });
    return { repReturn: rec };
  }

  function recordRepExpense(
    data,
    { repId, kind = 'fuel', amount, note = '', receiptRef = '', clientId = null, actor = 'rep' }
  ) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود');
    if (clientId) {
      const dup = data.repExpenses.find((e) => e.clientId === clientId);
      if (dup) return { expense: dup, duplicate: true };
    }
    const amt = r2(amount);
    if (!(amt > 0)) throw fail(400, 'مبلغ المصروف يجب أن يكون أكبر من صفر');
    const validKind = EXPENSE_KINDS.find((k) => k.key === kind) || EXPENSE_KINDS[3];
    const expense = {
      id: crypto.randomUUID(),
      repId: rep.id,
      repName: rep.name,
      kind: validKind.key,
      kindLabel: validKind.label,
      accountCode: validKind.accountCode,
      amount: amt,
      note: clean(note, 240),
      receiptRef: clean(receiptRef, 80),
      status: 'pending',
      repSettlementId: null,
      clientId: clientId || null,
      createdBy: clean(actor, 60),
      createdAt: new Date().toISOString(),
    };
    data.repExpenses.unshift(expense);
    recordAudit(data, {
      action: 'rep.expense.create',
      entity: 'repExpense',
      entityId: expense.id,
      actor,
      after: { repId: rep.id, kind: expense.kind, amount: amt },
    });
    return { expense };
  }

  return {
    recordRepReturn,
    approveRepReturn,
    rejectRepReturn,
    recordRepExpense,
  };
}
