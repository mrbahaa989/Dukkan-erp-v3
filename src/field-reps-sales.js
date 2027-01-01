// Field rep sales, credit approval gates, and customer collection workflows.
// Extracted from field-reps.js to keep core engine concise and maintainable.
import crypto from 'node:crypto';
import { recordAudit } from './audit-shifts.js';
import { getWarehouseStock } from './warehouses.js';
import { round2 as r2, round3 as r3, toMinor, fromMinor, multiplyToMinor, PIASTER_SCALE } from './money.js';
import { ALLOWED_PAY_METHODS, normalizeSalePayments } from './growth-suite.js';
import {
  normalizeGeo,
  haversineMeters,
  pushRiskEvent,
  getActiveRepShift,
  FAR_FROM_CUSTOMER_METERS,
} from './rep-security.js';

export function createRepSales({
  ensureFieldReps,
  getRepById,
  assertCustomerAssignedToRep,
  normalizeLineWithUnit,
  recordStockMove,
  pushRepAlert,
  nextSeq,
  clean,
  fail,
}) {
  // ---- Field Rep Sale (Multi-unit, fixed prices, discount cap, soft credit limit warning) ----
  /** @param {any} data @param {any} opts */
  /** @param {any} data @param {{ repId: any, payload?: any, books?: any, actor?: string, clientId?: any, isOwner?: boolean, bypassCreditApproval?: boolean }} opts */
  function createRepSale(
    data,
    { repId, payload = {}, books = null, actor = 'rep', clientId = null, isOwner = false, bypassCreditApproval = false }
  ) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود أو موقوف');
    const finalClientId = clientId || payload.clientId || null;
    if (finalClientId) {
      const dup = data.sales.find((s) => s.clientId === finalClientId);
      if (dup)
        return { sale: dup, duplicate: true, warnings: dup.creditOverrideWarning ? [dup.creditOverrideMessage] : [] };
      const dupReq = (data.repCreditRequests || []).find((c) => c.clientId === finalClientId);
      if (dupReq)
        return { creditRequest: dupReq, pendingApproval: dupReq.status === 'pending', duplicate: true, warnings: [] };
    }

    // Mock location detection & strict sale blocking (1 & 2 policy!)
    const saleGeo = normalizeGeo(
      payload.geo ? { ...payload.geo, capturedAt: payload.capturedAt || payload.geo.capturedAt } : null
    );
    const blockMock = data.repSettings?.blockMockLocation !== false;
    if (!isOwner && blockMock && (payload.isMock === true || payload.geo?.isMock === true || rep.mockLocationLocked)) {
      const reasonMsg =
        payload.isMock === true || payload.geo?.isMock === true
          ? 'تم اكتشاف موقع وهمي (Fake GPS) أثناء محاولة البيع — تم إيقاف البيع وتنبيه صاحب المحل'
          : 'البيع متوقف مؤقتًا بسبب رصد موقع وهمي سابق — أغلقه وأرسل قراءة GPS حقيقية أولًا';
      rep.mockLocationLocked = true;
      rep.mockLocationDetectedAt = new Date().toISOString();
      pushRiskEvent(data, {
        repId: rep.id,
        repName: rep.name,
        kind: 'mock_location',
        weight: 35,
        message: reasonMsg,
        geo: saleGeo,
      });
      pushRepAlert(data, {
        repId: rep.id,
        repName: rep.name,
        kind: 'mock_location',
        severity: 'bad',
        message: `${rep.name}: ${reasonMsg}`,
        geo: saleGeo,
      });
      throw fail(403, reasonMsg, { code: 'mock_location' });
    }
    if (!isOwner && data.repSettings?.requireSaleGeo && !saleGeo) {
      throw fail(400, 'يجب تفعيل GPS والتقاط موقع البيعة قبل إتمام الفاتورة', { code: 'geo_required' });
    }

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    if (!rawItems.length) throw fail(400, 'أضف صنفًا واحدًا على الأقل للفاتورة');

    const items = [];
    const requestedBaseByProd = new Map();
    for (const raw of rawItems) {
      const prod = (data.products || []).find(
        (p) => p.active !== false && (p.id === raw.productId || (raw.barcode && p.barcode === clean(raw.barcode, 40)))
      );
      if (!prod) throw fail(400, `صنف غير موجود: ${clean(raw.name || raw.productId || '', 60)}`);
      const line = normalizeLineWithUnit(prod, raw);
      // Fixed prices from catalog (per selected unit)
      if (!isOwner && raw.price !== undefined && raw.price !== null && raw.price !== '') {
        const sentMinor = toMinor(Number(raw.price), PIASTER_SCALE);
        const catMinor = toMinor(line.price, PIASTER_SCALE);
        if (sentMinor !== catMinor) {
          throw fail(400, `الأسعار ثابتة من النظام للصنف «${prod.name}» (${line.price} للوحدة ${line.unit})`);
        }
      }
      requestedBaseByProd.set(prod.id, r3((requestedBaseByProd.get(prod.id) || 0) + line.qtyInBase));
      items.push(line);
    }

    // Enforce van stock availability
    for (const [prodId, reqBase] of requestedBaseByProd) {
      const prod = data.products.find((p) => p.id === prodId);
      const avail = getWarehouseStock(prod, rep.vanWarehouseId);
      if (reqBase > avail + 1e-9) {
        throw fail(
          400,
          `الرصيد في عهدة ${rep.name} غير كافٍ للصنف «${prod.name}» (المتاح: ${avail} ${prod.unit || ''})`,
          {
            code: 'stock',
          }
        );
      }
    }

    const subtotalMinor = items.reduce((a, l) => a + multiplyToMinor(l.qty, l.price, PIASTER_SCALE), 0);
    const subtotal = fromMinor(subtotalMinor);

    const rawDiscount = Math.max(0, Number(payload.discount) || 0);
    const discountMinor = Math.min(subtotalMinor, toMinor(rawDiscount, PIASTER_SCALE));
    const discount = fromMinor(discountMinor);
    const discountPct = subtotal > 0 ? r2((discount / subtotal) * 100) : 0;
    if (!isOwner && discountPct > Number(rep.maxDiscountPercent || 0) + 0.01) {
      throw fail(400, `الخصم (${discountPct}%) يتجاوز الحد الأقصى المسموح للمندوب (${rep.maxDiscountPercent}%)`, {
        code: 'discount_cap',
      });
    }

    const rate = Math.max(0, Number(data.settings?.taxRate) || 0) / 100;
    const taxIncluded = Boolean(data.settings?.taxIncluded);
    const netAfterDiscMinor = Math.max(0, subtotalMinor - discountMinor);
    const taxMinor = rate
      ? taxIncluded
        ? netAfterDiscMinor - Math.round(netAfterDiscMinor / (1 + rate))
        : Math.round(netAfterDiscMinor * rate)
      : 0;
    const tax = fromMinor(taxMinor);
    const total = fromMinor(taxIncluded ? netAfterDiscMinor : netAfterDiscMinor + taxMinor);

    // Customer check (any active customer allowed; stock strictly deducted from rep custody)
    /** @type {any} */
    let party = null;
    if (payload.partyId) {
      party = isOwner
        ? (data.parties || []).find((p) => p.id === payload.partyId && p.type === 'customer' && p.active !== false)
        : assertCustomerAssignedToRep(data, rep, payload.partyId);
      if (!party) throw fail(404, 'العميل غير موجود');
    }

    let method = ALLOWED_PAY_METHODS.includes(payload.method)
      ? payload.method
      : payload.method === 'mixed'
        ? 'mixed'
        : 'cash';
    /** @type {any} */
    let payments = null;
    let creditAmount = 0;
    let paid = total;
    let change = 0;

    if (Array.isArray(payload.payments) && payload.payments.length > 0) {
      const split = /** @type {any} */ (
        normalizeSalePayments(
          payload,
          total,
          /** @type {any} */ ({
            lookupParty: (id) => (data.parties || []).find((x) => x.id === (id || payload.partyId)),
          })
        )
      );
      if (split?.error) throw fail(400, split.error);
      if (split) ({ method, payments, creditAmount, paid, change } = split);
      if (creditAmount > 0 && !party) throw fail(400, 'البيع الآجل يتطلب اختيار عميل');
    } else if (method === 'credit') {
      if (!party) throw fail(400, 'البيع الآجل يتطلب اختيار عميل');
      paid = Math.min(total, Math.max(0, r2(payload.paid ?? 0)));
      creditAmount = r2(Math.max(0, total - paid));
    } else {
      const tendered = payload.paid !== undefined && Number.isFinite(Number(payload.paid)) ? r2(payload.paid) : total;
      paid = tendered;
      change = method === 'cash' ? Math.max(0, r2(tendered - total)) : 0;
    }

    // Soft credit limit warning (NEVER blocks)
    const warnings = [];
    let creditOverrideWarning = false;
    let creditOverrideMessage = '';
    if (party && creditAmount > 0 && Number(party.creditLimit) > 0) {
      const projected = r2((Number(party.balance) || 0) + creditAmount);
      if (projected > Number(party.creditLimit) + 0.009) {
        creditOverrideWarning = true;
        creditOverrideMessage = `تنبيه ائتماني: العميل «${party.name}» تجاوز الحد (${projected} من أصل ${r2(party.creditLimit)})`;
        warnings.push(creditOverrideMessage);
      }
    }

    // Credit sale approval gate (owner must approve credit sales before posting/deducting stock!)
    const requireCreditApproval = data.repSettings?.requireCreditApproval !== false;
    if (!isOwner && !bypassCreditApproval && creditAmount > 0 && requireCreditApproval) {
      const reqObj = {
        id: `rcr-${crypto.randomUUID()}`,
        no: nextSeq(data, 'rep_credit_req', (data.repCreditRequests || []).length),
        repId: rep.id,
        repName: rep.name,
        repCode: rep.code,
        partyId: party?.id || null,
        partyName: party?.name || clean(payload.customer, 80),
        partyBalance: r2(party?.balance || 0),
        partyCreditLimit: r2(party?.creditLimit || 0),
        items: items.map((l) => ({
          productId: l.productId,
          name: l.name,
          unit: l.unit,
          unitFactor: l.unitFactor,
          qty: l.qty,
          qtyInBase: l.qtyInBase,
          price: l.price,
        })),
        subtotal,
        discount,
        tax,
        total,
        method,
        ...(payments ? { payments } : {}),
        paid,
        creditAmount,
        geo: saleGeo || null,
        shiftId: getActiveRepShift(data, rep.id)?.id || null,
        note: clean(payload.note, 240),
        warnings,
        creditOverrideWarning,
        creditOverrideMessage,
        status: 'pending',
        clientId: finalClientId,
        createdAt: new Date().toISOString(),
        reviewedAt: null,
        reviewedBy: null,
        rejectReason: '',
        saleId: null,
      };
      data.repCreditRequests.unshift(reqObj);
      if (data.repCreditRequests.length > 5000) data.repCreditRequests.length = 5000;
      pushRepAlert(data, {
        repId: rep.id,
        repName: rep.name,
        kind: 'credit_approval',
        severity: creditOverrideWarning ? 'bad' : 'warn',
        message: `طلب موافقة بيع آجل #${reqObj.no} من ${rep.name} للعميل «${reqObj.partyName}» بقيمة ${total} (آجل: ${creditAmount})`,
        refId: reqObj.id,
      });
      recordAudit(data, {
        action: 'rep.credit_request.create',
        entity: 'repCreditRequest',
        entityId: reqObj.id,
        actor,
        after: { repId: rep.id, total, creditAmount },
      });
      return { creditRequest: reqObj, pendingApproval: true, warnings };
    }

    // Active shift & distance check vs registered customer GPS
    const activeShift = getActiveRepShift(data, rep.id);
    /** @type {number | null} */
    let distanceFromCustomerM = null;
    if (party?.geo && saleGeo) {
      distanceFromCustomerM = haversineMeters(party.geo, saleGeo);
      if (distanceFromCustomerM !== null && distanceFromCustomerM > FAR_FROM_CUSTOMER_METERS) {
        pushRiskEvent(data, {
          repId: rep.id,
          repName: rep.name,
          kind: 'far_from_customer',
          weight: 10,
          message: `بيعة للعميل «${party.name}» من مسافة ${distanceFromCustomerM} متر عن موقعه المسجّل`,
          geo: saleGeo,
        });
      }
    }

    // Deduct stock from rep's van warehouse (in base unit)
    const no = Number(data.settings.nextSale) || 1;
    data.settings.nextSale = no + 1;
    for (const line of items) {
      const prod = data.products.find((p) => p.id === line.productId);
      recordStockMove(data, {
        product: prod,
        warehouseId: rep.vanWarehouseId,
        type: 'rep_sale',
        qtyDelta: -line.qtyInBase,
        note: `بيع مندوب #${no} (${line.qty} ${line.unit})`,
        ref: `#${no}`,
        by: actor,
        repId: rep.id,
        unit: line.unit,
        unitFactor: line.unitFactor,
        qtyInUnit: line.qty,
      });
    }

    // Normalize cost on items to match qtyInBase for accurate COGS in books.postSale
    const saleItems = items.map((l) => ({
      productId: l.productId,
      name: l.name,
      unit: l.unit,
      unitFactor: l.unitFactor,
      qty: l.qty,
      qtyInBase: l.qtyInBase,
      price: l.price,
      cost: r2(l.baseCost * l.unitFactor),
    }));

    const sale = {
      id: crypto.randomUUID(),
      no,
      at: payload.at || new Date().toISOString(),
      items: saleItems,
      subtotal,
      discount,
      tax,
      total,
      method,
      ...(payments ? { payments } : {}),
      paid,
      change,
      creditAmount,
      partyId: party?.id || null,
      customer: party?.name || clean(payload.customer, 80),
      warehouseId: rep.vanWarehouseId,
      repId: rep.id,
      repName: rep.name,
      repSettlementId: null,
      shiftId: payload.shiftId || activeShift?.id || null,
      geo: saleGeo || null,
      ...(distanceFromCustomerM !== null ? { distanceFromCustomerM } : {}),
      channel: 'field_rep',
      creditOverrideWarning,
      creditOverrideMessage,
      by: actor,
      clientId: finalClientId,
      receiptToken: crypto.randomBytes(12).toString('base64url'),
      refunded: false,
    };
    data.sales.unshift(sale);
    if (books) books.postSale(sale, actor);
    if (saleGeo) {
      rep.lastLocation = { ...saleGeo, isMock: false, shiftId: activeShift?.id || null, at: sale.at };
    }

    if (creditOverrideWarning) {
      pushRepAlert(data, {
        repId: rep.id,
        repName: rep.name,
        kind: 'credit_warning',
        severity: 'warn',
        message: `${creditOverrideMessage} — فاتورة #${sale.no} (${rep.name})`,
        refId: sale.id,
      });
    }

    if (payload.visitId) {
      const v = data.repVisits.find((x) => x.id === payload.visitId && x.repId === rep.id);
      if (v) {
        v.outcome = 'sale';
        v.saleId = sale.id;
        v.checkOutAt = new Date().toISOString();
        if (saleGeo && !v.geo) v.geo = saleGeo;
      }
    } else if (party) {
      data.repVisits.unshift({
        id: crypto.randomUUID(),
        repId: rep.id,
        repName: rep.name,
        partyId: party.id,
        partyName: party.name,
        outcome: 'sale',
        reason: '',
        note: `فاتورة #${sale.no}`,
        geo: saleGeo || null,
        saleId: sale.id,
        checkInAt: sale.at,
        checkOutAt: sale.at,
        createdAt: sale.at,
      });
    }

    recordAudit(data, {
      action: 'rep.sale.create',
      entity: 'sale',
      entityId: sale.id,
      actor,
      after: { no: sale.no, repId: rep.id, total, method, creditOverrideWarning, hasGeo: Boolean(saleGeo) },
    });
    return { sale, warnings };
  }

  /** Owner approves a pending rep credit sale request -> creates real sale & deducts van stock. */
  function approveRepCreditRequest(data, { requestId, books = null, actor = 'owner' }) {
    ensureFieldReps(data);
    const reqObj = data.repCreditRequests.find((c) => c.id === requestId);
    if (!reqObj) throw fail(404, 'طلب البيع الآجل غير موجود');
    if (reqObj.status !== 'pending') throw fail(409, 'تمت معالجة هذا الطلب مسبقًا');
    const out = createRepSale(data, {
      repId: reqObj.repId,
      payload: {
        partyId: reqObj.partyId,
        customer: reqObj.partyName,
        items: reqObj.items.map((it) => ({ productId: it.productId, unit: it.unit, qty: it.qty, price: it.price })),
        discount: reqObj.discount,
        method: reqObj.method,
        ...(reqObj.payments ? { payments: reqObj.payments } : {}),
        paid: reqObj.paid,
        geo: reqObj.geo,
        shiftId: reqObj.shiftId || null,
        at: new Date().toISOString(),
      },
      books,
      actor,
      isOwner: true,
      bypassCreditApproval: true,
    });
    reqObj.status = 'approved';
    reqObj.reviewedAt = new Date().toISOString();
    reqObj.reviewedBy = actor;
    reqObj.saleId = out.sale?.id || null;
    recordAudit(data, {
      action: 'rep.credit_request.approve',
      entity: 'repCreditRequest',
      entityId: reqObj.id,
      actor,
      after: { saleId: reqObj.saleId, total: reqObj.total },
    });
    return { creditRequest: reqObj, sale: out.sale, warnings: out.warnings || [] };
  }

  /** Owner rejects a pending rep credit sale request. */
  function rejectRepCreditRequest(data, { requestId, reason = '', actor = 'owner' }) {
    ensureFieldReps(data);
    const reqObj = data.repCreditRequests.find((c) => c.id === requestId);
    if (!reqObj) throw fail(404, 'طلب البيع الآجل غير موجود');
    if (reqObj.status !== 'pending') throw fail(409, 'تمت معالجة هذا الطلب مسبقًا');
    reqObj.status = 'rejected';
    reqObj.reviewedAt = new Date().toISOString();
    reqObj.reviewedBy = actor;
    reqObj.rejectReason = clean(reason || 'مرفوض من صاحب المحل', 240);
    recordAudit(data, {
      action: 'rep.credit_request.reject',
      entity: 'repCreditRequest',
      entityId: reqObj.id,
      actor,
      after: { reason: reqObj.rejectReason },
    });
    return { creditRequest: reqObj };
  }

  // ---- Rep Collection (counted in actual cash for commission) ----
  /** @param {any} data @param {{ repId: any, partyId: any, amount: number, method?: string, note?: string, ref?: string, clientId?: any, books?: any, actor?: string, isOwner?: boolean }} opts */
  function recordRepCollection(
    data,
    {
      repId,
      partyId,
      amount,
      method = 'cash',
      note = '',
      ref = '',
      clientId = null,
      books = null,
      actor = 'rep',
      isOwner = false,
    }
  ) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود');
    if (clientId) {
      const dup = (data.ledgerEntries || []).find((e) => e.clientId === clientId);
      if (dup) return { entry: dup, duplicate: true };
    }
    const party = isOwner
      ? (data.parties || []).find((x) => x.id === partyId && x.type === 'customer')
      : assertCustomerAssignedToRep(data, rep, partyId);
    if (!party) throw fail(404, 'العميل غير موجود');
    const amt = r2(amount);
    if (!(amt > 0)) throw fail(400, 'المبلغ يجب أن يكون أكبر من صفر');
    const payMethod = method === 'cash' ? 'cash' : 'bank';

    let out;
    if (books && typeof books.partyPayment === 'function') {
      out = books.partyPayment({
        partyId: party.id,
        amount: amt,
        method: payMethod,
        ref: clean(ref || `REP-${rep.code}`, 60),
        note: clean(note || `تحصيل ميداني بواسطة ${rep.name}`, 200),
        by: actor,
      });
      out.entry.repId = rep.id;
      out.entry.repName = rep.name;
      out.entry.repSettlementId = null;
      if (clientId) out.entry.clientId = clientId;
    } else {
      throw fail(500, 'دفتر الحسابات غير متاح');
    }
    recordAudit(data, {
      action: 'rep.collection.create',
      entity: 'party',
      entityId: party.id,
      actor,
      after: { repId: rep.id, amount: amt, method: payMethod },
    });
    return out;
  }

  return { createRepSale, approveRepCreditRequest, rejectRepCreditRequest, recordRepCollection };
}
