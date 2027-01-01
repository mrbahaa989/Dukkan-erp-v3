// Server-authoritative sync sale application helpers extracted from sync-apply.js.
import crypto from 'node:crypto';
import { findOpenShift, recordAudit } from './audit-shifts.js';
import { normalizeSalePayments, ALLOWED_PAY_METHODS, getEffectivePrice } from './growth-suite.js';
import { round2, round3, toMinor, fromMinor, multiplyToMinor, PIASTER_SCALE, computeTotals } from './money.js';
import { ensureWarehouses, getWarehouseStock, setWarehouseStock } from './warehouses.js';
import { consumeBatchFEFO } from './units-batches.js';

const r2 = round2;
const r3 = round3;
const clean = (v, max = 120) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const normPhone = (v) => String(v ?? '').replace(/\D/g, '');

export function resolveCustomerParty(data, pl) {
  const parties = Array.isArray(data.parties) ? data.parties : [];
  if (pl.partyId) {
    const byId = parties.find((p) => p.id === pl.partyId && p.type === 'customer');
    if (byId) return byId;
  }
  const phone = normPhone(pl.customerPhone || pl.phone || '');
  if (phone.length >= 8) {
    const matches = parties.filter((p) => p.type === 'customer' && normPhone(p.phone).endsWith(phone.slice(-8)));
    if (matches.length === 1) return matches[0];
  }
  return null;
}

export function findShiftForSync(data, actor, isoAt) {
  const shifts = Array.isArray(data.shifts) ? data.shifts : [];
  const t = Date.parse(isoAt || '') || 0;
  if (t > 0) {
    const covering = shifts.find((s) => {
      const start = Date.parse(s.openedAt || '') || 0;
      const end = s.closedAt ? Date.parse(s.closedAt) || Infinity : Infinity;
      return s.status === 'open' && t >= start && t <= end;
    });
    if (covering) return covering;
  }
  return findOpenShift(data, actor);
}

/**
 * Applies a server-authoritative synced `sale` creation event with stock, FEFO, tax,
 * split-payment, credit limit, and double-entry accounting rollback guarantees.
 */
export function applySyncSaleEvent(data, event, { pl, books, isOwner, hasPerm, actor, nowIso, opts }) {
  data.sales ||= [];
  data.products ||= [];
  data.moves ||= [];
  const existingSale = data.sales.find((s) => s.clientId === event.id || s.syncEntityId === event.entityId);
  if (existingSale) {
    if (books) {
      if (!existingSale.id) existingSale.id = existingSale.syncEntityId || existingSale.clientId || crypto.randomUUID();
      books.postSale(existingSale, existingSale.by || actor);
    }
    return { status: 'applied' };
  }
  if (!Array.isArray(pl.items) || !pl.items.length) {
    return { status: 'pending_review', reason: 'فاتورة المزامنة تحتاج قائمة أصناف لتطبيقها على المخزون' };
  }

  const items = [];
  const requestedByProd = new Map();
  const allowNegative = Boolean(data.settings?.allowNegative);
  const trustedPrices = isOwner && opts.trustedPrices === true;
  for (const raw of pl.items) {
    const qty = Number(raw?.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { status: 'pending_review', reason: 'بند فاتورة غير صالح في عملية المزامنة' };
    }
    const prod = data.products.find(
      (p) => p.active !== false && (p.id === raw.productId || (raw.barcode && p.barcode === clean(raw.barcode, 40)))
    );
    if (books && !prod) {
      return {
        status: 'pending_review',
        reason: `صنف غير مطابق على الخادم: ${clean(raw.name || raw.barcode || raw.productId || 'صنف غير معروف', 60)}`,
      };
    }
    const expectedPrice = prod ? r2(getEffectivePrice(prod)) : null;
    const hasRawPrice = raw?.price !== undefined && raw?.price !== null && raw?.price !== '';
    const rawPrice = hasRawPrice ? Number(raw.price) : expectedPrice;
    if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice < 0) {
      return { status: 'pending_review', reason: 'بند فاتورة غير صالح في عملية المزامنة' };
    }
    if (prod && !trustedPrices && toMinor(rawPrice, PIASTER_SCALE) !== toMinor(expectedPrice, PIASTER_SCALE)) {
      return {
        status: 'pending_review',
        reason: `اختلاف سعر الصنف «${prod.name}»: المرسل ${r2(rawPrice)} مقابل سعر الكتالوج ${expectedPrice}`,
      };
    }
    const safeQty = r3(qty);
    if (prod) requestedByProd.set(prod.id, r3((requestedByProd.get(prod.id) || 0) + safeQty));
    items.push({
      productId: prod ? prod.id : clean(raw.productId || '', 100),
      name: clean(raw.name || prod?.name || 'صنف', 120),
      unit: clean(raw.unit || prod?.unit || '', 40),
      qty: safeQty,
      price: prod && !trustedPrices ? expectedPrice : r2(rawPrice),
      cost: prod ? r2(prod.cost || 0) : r2(raw.cost || 0),
      _prod: prod || null,
    });
  }

  const requestedWhId = clean(pl.warehouseId || opts.warehouseId || '', 80);
  /** @type {any} */
  let activeWh = null;
  if (requestedWhId) {
    ensureWarehouses(data, data.settings?.lang);
    activeWh = (data.warehouses || []).find((w) => w.id === requestedWhId && w.active !== false) || null;
    if (!activeWh) {
      return { status: 'pending_review', reason: 'الفرع أو المخزن المحدد غير موجود أو غير نشط' };
    }
  }
  const defaultWhId =
    Array.isArray(data.warehouses) && data.warehouses.length > 0
      ? (data.warehouses.find((w) => w.active !== false) || data.warehouses[0]).id
      : '';
  const stockWhId = activeWh?.id || defaultWhId;

  if (!allowNegative) {
    for (const [prodId, reqQty] of requestedByProd) {
      const prod = data.products.find((p) => p.id === prodId);
      if (!prod) continue;
      const available =
        stockWhId && (activeWh || (prod.stocks && typeof prod.stocks === 'object'))
          ? getWarehouseStock(prod, stockWhId)
          : Number(prod.stock) || 0;
      if (reqQty > available + 1e-9) {
        return { status: 'pending_review', reason: `Not enough stock: ${prod.name} (${available})` };
      }
    }
  }

  const subtotalMinor = items.reduce((a, l) => a + multiplyToMinor(l.qty, l.price, PIASTER_SCALE), 0);
  const subtotal = fromMinor(subtotalMinor);

  const hasRawDiscount = pl.discount !== undefined && pl.discount !== null && pl.discount !== '';
  const rawDiscount = hasRawDiscount ? Number(pl.discount) : 0;
  if (!Number.isFinite(rawDiscount) || rawDiscount < 0)
    return { status: 'pending_review', reason: 'قيمة الخصم غير صالحة في عملية المزامنة' };
  const discountMinor = toMinor(rawDiscount, PIASTER_SCALE);
  if (discountMinor > 0 && !hasPerm('discount'))
    return { status: 'pending_review', reason: 'الخصم محتاج صلاحية من المالك' };
  if (discountMinor > subtotalMinor) return { status: 'pending_review', reason: 'قيمة الخصم تتجاوز إجمالي الفاتورة' };
  const discount = fromMinor(discountMinor);

  const hasRawTax = pl.tax !== undefined && pl.tax !== null && pl.tax !== '';
  const rawTax = hasRawTax ? Number(pl.tax) : 0;
  if (!Number.isFinite(rawTax) || rawTax < 0)
    return { status: 'pending_review', reason: 'قيمة الضريبة غير صالحة في عملية المزامنة' };
  const taxMinor = toMinor(rawTax, PIASTER_SCALE);
  let tax = fromMinor(taxMinor);
  /** @type {boolean | null} */
  let serverIncluded = null;
  if (!trustedPrices && opts.forceAcceptPrice !== true) {
    const expected = computeTotals(items, discount, {
      taxRate: Number(data.settings?.taxRate) || 0,
      taxIncluded: data.settings?.taxIncluded !== false,
    });
    serverIncluded = data.settings?.taxIncluded !== false;
    if (hasRawTax && Math.abs(taxMinor - toMinor(expected.tax, PIASTER_SCALE)) > 1) {
      return {
        status: 'pending_review',
        reason: `اختلاف الضريبة: المرسل ${tax} مقابل المحسوب على الخادم ${expected.tax}`,
      };
    }
    tax = expected.tax;
  }
  const taxIncluded =
    serverIncluded ??
    (pl.taxIncluded === true ||
      (pl.taxIncluded === undefined &&
        taxMinor > 0 &&
        pl.total !== undefined &&
        Math.abs(toMinor(pl.total, PIASTER_SCALE) - (subtotalMinor - discountMinor)) <= 1));
  const totalMinor = taxIncluded
    ? Math.max(0, subtotalMinor - discountMinor)
    : Math.max(0, subtotalMinor - discountMinor + toMinor(tax, PIASTER_SCALE));
  const total = fromMinor(totalMinor);

  const lookupParty = (id) => resolveCustomerParty(data, { ...pl, partyId: id || pl.partyId });
  let method = ALLOWED_PAY_METHODS.includes(pl.method) ? pl.method : pl.method === 'mixed' ? 'mixed' : 'cash';
  /** @type {any} */
  let payments = null;
  /** @type {any} */
  let partyId = null;
  let creditAmount = 0;
  let paid = total;
  let change = 0;
  let customerName = clean(pl.customer || '', 80);

  if (Array.isArray(pl.payments) && pl.payments.length > 0) {
    const split = /** @type {any} */ (normalizeSalePayments(pl, total, /** @type {any} */ ({ lookupParty })));
    if (split?.error) return { status: 'pending_review', reason: split.error };
    if (split) {
      ({ method, payments, creditAmount, partyId, paid, change } = split);
      if (partyId && !customerName) {
        customerName = (data.parties || []).find((x) => x.id === partyId)?.name || customerName;
      }
    }
  } else if (method === 'credit') {
    const party = resolveCustomerParty(data, pl);
    if (books && (!party || party.active === false)) {
      return { status: 'pending_review', reason: 'فاتورة آجلة بدون عميل مسجّل ومطابق على الخادم' };
    }
    paid = Math.min(total, Math.max(0, r2(pl.paid ?? 0)));
    creditAmount = r2(Math.max(0, total - paid));
    if (party) {
      if (books && party.creditLimit > 0 && r2((party.balance || 0) + creditAmount) > party.creditLimit + 0.009) {
        return { status: 'pending_review', reason: `تجاوز حد الائتمان للعميل ${party.name}` };
      }
      partyId = party.id;
      if (!customerName) customerName = party.name;
    }
  } else {
    const tendered = pl.paid !== undefined && Number.isFinite(Number(pl.paid)) ? r2(pl.paid) : total;
    if (method === 'cash' && tendered < total - 0.009) {
      return { status: 'pending_review', reason: `الدفع النقدي أقل من الإجمالي: ${tendered} < ${total}` };
    }
    if (method !== 'cash' && method !== 'credit' && Math.abs(tendered - total) > 0.009) {
      return { status: 'pending_review', reason: `مبلغ الدفع (${tendered}) لا يساوي إجمالي الفاتورة (${total})` };
    }
    paid = tendered;
    change = method === 'cash' ? Math.max(0, r2(tendered - total)) : 0;
    const party = resolveCustomerParty(data, pl);
    if (party) {
      partyId = party.id;
      if (!customerName) customerName = party.name;
    }
  }

  data.settings ||= {};
  const syncSnapshot = JSON.stringify(data);
  const restoreSyncSnapshot = () => {
    const saved = JSON.parse(syncSnapshot);
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, saved);
  };
  const no = Number(data.settings.nextNo) || 1001;
  data.settings.nextNo = no + 1;

  const at = event.createdAt || nowIso;
  const shift = findShiftForSync(data, actor, at);
  const sale = {
    id: data.sales.some((s) => s.id === (event.entityId || event.id))
      ? crypto.randomUUID()
      : event.entityId || event.id || crypto.randomUUID(),
    no,
    at,
    items,
    subtotal,
    discount,
    tax,
    total,
    method,
    ...(payments ? { payments } : {}),
    ...(activeWh ? { warehouseId: /** @type {any} */ (activeWh).id } : {}),
    paid,
    change,
    creditAmount,
    partyId,
    customer: customerName,
    shiftId: shift?.id || null,
    by: actor,
    clientId: event.id,
    syncEntityId: event.entityId,
    receiptToken: crypto.randomBytes(12).toString('base64url'),
    batches: [],
    refunded: false,
    refundedAt: null,
  };
  try {
    if (books) books.postSale(sale, actor);
  } catch (err) {
    restoreSyncSnapshot();
    return { status: 'pending_review', reason: err?.message || 'تعذر ترحيل فاتورة المزامنة محاسبيًا' };
  }

  try {
    const batchAllocations = [];
    for (const l of items) {
      if (l._prod) {
        let moveWhId = activeWh ? activeWh.id : '';
        if (activeWh) {
          const curWh = getWarehouseStock(l._prod, activeWh.id);
          setWarehouseStock(l._prod, activeWh.id, r3(curWh - l.qty));
        } else if (
          l._prod.stocks &&
          typeof l._prod.stocks === 'object' &&
          Array.isArray(data.warehouses) &&
          data.warehouses.length > 0
        ) {
          moveWhId = data.warehouses[0].id;
          setWarehouseStock(l._prod, moveWhId, r3(getWarehouseStock(l._prod, moveWhId) - l.qty));
        } else {
          l._prod.stock = r3((Number(l._prod.stock) || 0) - l.qty);
        }
        data.moves.unshift({
          id: crypto.randomUUID(),
          syncEventId: event.id,
          productId: l._prod.id,
          ...(moveWhId ? { warehouseId: moveWhId } : {}),
          type: 'sale',
          qty: r3(-l.qty),
          after: l._prod.stock,
          cost: l.cost,
          ref: `#${no}`,
          by: actor,
          at,
        });
        const fefo = consumeBatchFEFO(data, {
          productId: l._prod.id,
          qty: l.qty,
          warehouseId: activeWh?.id || requestedWhId || null,
        });
        if (fefo.consumed?.length) batchAllocations.push({ productId: l._prod.id, consumed: fefo.consumed });
      }
      delete l._prod;
    }

    if (batchAllocations.length) /** @type {any} */ (sale).batches = batchAllocations;
    data.sales.unshift(sale);
    recordAudit(data, {
      action: 'sync.sale.apply',
      entity: 'sale',
      entityId: sale.id,
      actor,
      after: {
        no: sale.no,
        total: sale.total,
        method: sale.method,
        shiftId: sale.shiftId,
        partyId: sale.partyId,
        warehouseId: sale.warehouseId || null,
      },
    });
  } catch (err) {
    restoreSyncSnapshot();
    return { status: 'pending_review', reason: err?.message || 'تعذر إتمام فاتورة المزامنة' };
  }
  return { status: 'applied' };
}
