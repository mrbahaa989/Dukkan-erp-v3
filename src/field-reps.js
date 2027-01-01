// Field Sales Rep (Van Sales) & Custody ERP engine.
// Handles rep profiles, van/damaged warehouses, stock requests, rep-to-rep transfers,
// routes & GPS visits, multi-unit field sales with soft credit warnings, collections,
// good/damaged/expired returns, road expenses, commissions on collected cash,
// daily settlements with strict variance lock option, and double-entry postings.
import crypto from 'node:crypto';
import { CODES } from './books.js';
import { recordAudit } from './audit-shifts.js';
import { ensureWarehouses, createWarehouse, getWarehouseStock, setWarehouseStock } from './warehouses.js';
import { ensureUnitsAndBatches, resolveUnitQty } from './units-batches.js';
import { round2 as r2, round3 as r3 } from './money.js';
import { getEffectivePrice } from './growth-suite.js';
import { ensureRepSecurityState } from './rep-security.js';
import { createRepAnalytics } from './field-reps-analytics.js';
import { createRepTransfers } from './field-reps-transfers.js';
import { createRepCustomers } from './field-reps-customers.js';
import { createRepReturns } from './field-reps-returns.js';
import { createRepSales } from './field-reps-sales.js';

const clean = (v, max = 160) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const normPhone = (v) => String(v ?? '').replace(/\D/g, '');
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export const NO_SALE_REASONS = [
  'المحل مغلق',
  'لا يحتاج بضاعة حاليًا',
  'السعر مرتفع',
  'لم يتوفر كاش',
  'العميل غير متواجد',
  'سبب آخر',
];

export const EXPENSE_KINDS = [
  { key: 'fuel', label: 'وقود', accountCode: '5150' },
  { key: 'maintenance', label: 'صيانة سيارة', accountCode: '5170' },
  { key: 'tolls', label: 'رسوم طريق ومواقف', accountCode: '5150' },
  { key: 'other', label: 'مصروف طريق آخر', accountCode: '5110' },
];

export function ensureFieldReps(data) {
  if (!Array.isArray(data.repProfiles)) data.repProfiles = [];
  if (!Array.isArray(data.repStockRequests)) data.repStockRequests = [];
  if (!Array.isArray(data.repTransferRequests)) data.repTransferRequests = [];
  if (!Array.isArray(data.repVisits)) data.repVisits = [];
  if (!Array.isArray(data.repExpenses)) data.repExpenses = [];
  if (!Array.isArray(data.repReturns)) data.repReturns = [];
  if (!Array.isArray(data.repSettlements)) data.repSettlements = [];
  if (!Array.isArray(data.repAlerts)) data.repAlerts = [];
  if (!Array.isArray(data.repRoutes)) data.repRoutes = [];
  if (!data.repSettings || typeof data.repSettings !== 'object') {
    data.repSettings = {
      separateDamaged: true,
      requireOwnerApprovalForDamaged: true,
      strictVarianceLock: false,
      defaultMaxDiscountPercent: 5,
      defaultCommissionRate: 2,
      autoReceiveOnApprove: true,
      requireCreditApproval: true,
      requireBoundDevice: false,
      blockMockLocation: true,
      requireSaleGeo: false,
    };
  } else {
    if (typeof data.repSettings.requireCreditApproval !== 'boolean') data.repSettings.requireCreditApproval = true;
    if (typeof data.repSettings.requireBoundDevice !== 'boolean') data.repSettings.requireBoundDevice = false;
    if (typeof data.repSettings.blockMockLocation !== 'boolean') data.repSettings.blockMockLocation = true;
    if (typeof data.repSettings.requireSaleGeo !== 'boolean') data.repSettings.requireSaleGeo = false;
  }
  ensureRepSecurityState(data);
  if (!data.seq || typeof data.seq !== 'object') data.seq = {};
  ensureWarehouses(data, data.settings?.lang || 'ar');
  ensureUnitsAndBatches(data);
  if (!Array.isArray(data.parties)) data.parties = [];
  if (!Array.isArray(data.moves)) data.moves = [];
  if (!Array.isArray(data.sales)) data.sales = [];
  return data;
}

const nextSeq = (data, key, floor = 0) => {
  data.seq ||= {};
  data.seq[key] = Math.max(Number(data.seq[key]) || 0, floor) + 1;
  return data.seq[key];
};

function getMainWarehouse(data) {
  ensureWarehouses(data, data.settings?.lang || 'ar');
  return data.warehouses.find((w) => w.type === 'warehouse' && w.active !== false) || data.warehouses[0];
}

function getOrCreateMainDamagedWarehouse(data, actor = 'system') {
  ensureWarehouses(data, data.settings?.lang || 'ar');
  let wh = data.warehouses.find((w) => w.type === 'damaged' && w.active !== false);
  if (!wh) {
    const out = createWarehouse(data, {
      name: 'مخزن التالف والمنتهي الرئيسي',
      code: 'DMG-MAIN',
      type: 'damaged',
      actor,
    });
    wh = out.warehouse;
  }
  return wh;
}

export function pushRepAlert(
  data,
  { repId = null, repName = '', kind = 'info', severity = 'warn', message = '', refId = null, geo = null }
) {
  ensureFieldReps(data);
  const alert = {
    id: crypto.randomUUID(),
    repId,
    repName: clean(repName, 80),
    kind: clean(kind, 40),
    severity: ['info', 'warn', 'bad'].includes(severity) ? severity : 'warn',
    message: clean(message, 260),
    refId,
    ...(geo ? { geo } : {}),
    read: false,
    at: new Date().toISOString(),
  };
  data.repAlerts.unshift(alert);
  if (data.repAlerts.length > 500) data.repAlerts.length = 500;
  return alert;
}

export function getRepById(data, repId) {
  ensureFieldReps(data);
  return data.repProfiles.find((r) => r.id === repId) || null;
}

export function getRepByActor(data, { userId = '', actorName = '', warehouseId = '' } = {}) {
  ensureFieldReps(data);
  if (userId) {
    const byUser = data.repProfiles.find((r) => r.active !== false && r.userId === userId);
    if (byUser) return byUser;
  }
  if (warehouseId) {
    const byWh = data.repProfiles.find((r) => r.active !== false && r.vanWarehouseId === warehouseId);
    if (byWh) return byWh;
  }
  if (actorName) {
    const norm = String(actorName).trim().toLowerCase();
    const byName = data.repProfiles.find(
      (r) =>
        r.active !== false &&
        (String(r.name || '')
          .trim()
          .toLowerCase() === norm ||
          String(r.userName || '')
            .trim()
            .toLowerCase() === norm)
    );
    if (byName) return byName;
  }
  return null;
}

export function updateRepSettings(data, patch = {}, actor = 'owner') {
  ensureFieldReps(data);
  const s = data.repSettings;
  if (typeof patch.separateDamaged === 'boolean') s.separateDamaged = patch.separateDamaged;
  if (typeof patch.requireOwnerApprovalForDamaged === 'boolean')
    s.requireOwnerApprovalForDamaged = patch.requireOwnerApprovalForDamaged;
  if (typeof patch.strictVarianceLock === 'boolean') s.strictVarianceLock = patch.strictVarianceLock;
  if (typeof patch.autoReceiveOnApprove === 'boolean') s.autoReceiveOnApprove = patch.autoReceiveOnApprove;
  if (typeof patch.requireCreditApproval === 'boolean') s.requireCreditApproval = patch.requireCreditApproval;
  if (typeof patch.requireBoundDevice === 'boolean') s.requireBoundDevice = patch.requireBoundDevice;
  if (typeof patch.blockMockLocation === 'boolean') s.blockMockLocation = patch.blockMockLocation;
  if (typeof patch.requireSaleGeo === 'boolean') s.requireSaleGeo = patch.requireSaleGeo;
  if (patch.defaultMaxDiscountPercent !== undefined) {
    const v = Number(patch.defaultMaxDiscountPercent);
    if (!Number.isFinite(v) || v < 0 || v > 100) throw fail(400, 'نسبة الخصم الافتراضية يجب أن تكون بين 0 و 100');
    s.defaultMaxDiscountPercent = r2(v);
  }
  if (patch.defaultCommissionRate !== undefined) {
    const v = Number(patch.defaultCommissionRate);
    if (!Number.isFinite(v) || v < 0 || v > 100) throw fail(400, 'نسبة العمولة الافتراضية يجب أن تكون بين 0 و 100');
    s.defaultCommissionRate = r2(v);
  }
  recordAudit(data, {
    action: 'rep.settings.update',
    entity: 'repSettings',
    entityId: 'default',
    actor,
    after: { ...s },
  });
  return s;
}

export function createRepProfile(data, payload = {}, actor = 'owner') {
  ensureFieldReps(data);
  const name = clean(payload.name, 80);
  if (!name) throw fail(400, 'اسم المندوب مطلوب');
  const code = clean(payload.code || `REP-${nextSeq(data, 'rep_profile', data.repProfiles.length)}`, 24)
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (!code) throw fail(400, 'كود المندوب غير صالح');
  if (data.repProfiles.some((r) => r.code === code)) throw fail(409, 'كود المندوب مستخدم بالفعل');

  const commissionRate =
    payload.commissionRate !== undefined && payload.commissionRate !== ''
      ? Number(payload.commissionRate)
      : Number(data.repSettings.defaultCommissionRate || 0);
  const maxDiscountPercent =
    payload.maxDiscountPercent !== undefined && payload.maxDiscountPercent !== ''
      ? Number(payload.maxDiscountPercent)
      : Number(data.repSettings.defaultMaxDiscountPercent || 0);
  if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
    throw fail(400, 'نسبة العمولة يجب أن تكون بين 0 و 100');
  }
  if (!Number.isFinite(maxDiscountPercent) || maxDiscountPercent < 0 || maxDiscountPercent > 100) {
    throw fail(400, 'الحد الأقصى للخصم يجب أن يكون بين 0 و 100');
  }

  const vanRes = createWarehouse(data, {
    name: `عهدة ${name}`,
    code: `VAN-${code}`,
    type: 'van',
    actor,
  });
  if (vanRes.error) throw fail(400, vanRes.error);

  const dmgRes = createWarehouse(data, {
    name: `تالف ${name}`,
    code: `DMG-${code}`,
    type: 'van_damaged',
    actor,
  });
  if (dmgRes.error) throw fail(400, dmgRes.error);

  const rep = {
    id: `rep-${crypto.randomUUID()}`,
    code,
    name,
    phone: clean(normPhone(payload.phone), 30),
    vehicle: clean(payload.vehicle, 60),
    userId: clean(payload.userId, 80) || null,
    userName: clean(payload.userName, 60) || name,
    vanWarehouseId: vanRes.warehouse?.id || '',
    damagedWarehouseId: dmgRes.warehouse?.id || '',
    commissionRate: r2(commissionRate),
    maxDiscountPercent: r2(maxDiscountPercent),
    separateDamaged:
      typeof payload.separateDamaged === 'boolean'
        ? payload.separateDamaged
        : Boolean(data.repSettings.separateDamaged),
    requireOwnerApprovalForDamaged:
      typeof payload.requireOwnerApprovalForDamaged === 'boolean'
        ? payload.requireOwnerApprovalForDamaged
        : Boolean(data.repSettings.requireOwnerApprovalForDamaged),
    strictVarianceLock:
      typeof payload.strictVarianceLock === 'boolean'
        ? payload.strictVarianceLock
        : Boolean(data.repSettings.strictVarianceLock),
    cashVarianceBalance: 0,
    commissionPayableBalance: 0,
    dailyTarget: Math.max(0, r2(payload.dailyTarget || 0)),
    active: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastSettlementAt: null,
  };
  data.repProfiles.push(rep);
  recordAudit(data, {
    action: 'rep.create',
    entity: 'rep',
    entityId: rep.id,
    actor,
    after: { name: rep.name, code: rep.code, vanWarehouseId: rep.vanWarehouseId },
  });
  return rep;
}

export function updateRepProfile(data, repId, patch = {}, actor = 'owner') {
  const rep = getRepById(data, repId);
  if (!rep) throw fail(404, 'المندوب غير موجود');
  if (patch.name !== undefined) {
    const nm = clean(patch.name, 80);
    if (!nm) throw fail(400, 'اسم المندوب مطلوب');
    rep.name = nm;
  }
  if (patch.phone !== undefined) rep.phone = clean(normPhone(patch.phone), 30);
  if (patch.vehicle !== undefined) rep.vehicle = clean(patch.vehicle, 60);
  if (patch.userId !== undefined) rep.userId = clean(patch.userId, 80) || null;
  if (patch.userName !== undefined) rep.userName = clean(patch.userName, 60) || rep.name;
  if (patch.commissionRate !== undefined) {
    const v = Number(patch.commissionRate);
    if (!Number.isFinite(v) || v < 0 || v > 100) throw fail(400, 'نسبة العمولة يجب أن تكون بين 0 و 100');
    rep.commissionRate = r2(v);
  }
  if (patch.maxDiscountPercent !== undefined) {
    const v = Number(patch.maxDiscountPercent);
    if (!Number.isFinite(v) || v < 0 || v > 100) throw fail(400, 'الحد الأقصى للخصم يجب أن يكون بين 0 و 100');
    rep.maxDiscountPercent = r2(v);
  }
  if (patch.dailyTarget !== undefined) rep.dailyTarget = Math.max(0, r2(patch.dailyTarget || 0));
  if (typeof patch.separateDamaged === 'boolean') rep.separateDamaged = patch.separateDamaged;
  if (typeof patch.requireOwnerApprovalForDamaged === 'boolean')
    rep.requireOwnerApprovalForDamaged = patch.requireOwnerApprovalForDamaged;
  if (typeof patch.strictVarianceLock === 'boolean') rep.strictVarianceLock = patch.strictVarianceLock;
  if (typeof patch.active === 'boolean') rep.active = patch.active;
  rep.updatedAt = new Date().toISOString();
  recordAudit(data, {
    action: 'rep.update',
    entity: 'rep',
    entityId: rep.id,
    actor,
    after: {
      name: rep.name,
      commissionRate: rep.commissionRate,
      maxDiscountPercent: rep.maxDiscountPercent,
      active: rep.active,
    },
  });
  return rep;
}

export function normalizeLineWithUnit(product, rawLine = {}) {
  const qty = Number(rawLine.qty);
  if (!Number.isFinite(qty) || qty <= 0) throw fail(400, `كمية غير صالحة للصنف ${product?.name || ''}`);
  const requestedUnit = clean(rawLine.unit || rawLine.unitName || '', 40);
  const resolved = resolveUnitQty(product, /** @type {any} */ (requestedUnit || null), qty);
  const catalogPrice = r2(requestedUnit && resolved.factor !== 1 ? resolved.unitPrice : getEffectivePrice(product));
  return {
    productId: product.id,
    name: product.name,
    sku: product.sku || '',
    barcode: product.barcode || '',
    baseUnit: product.unit || 'قطعة',
    unit: resolved.unitName || product.unit || 'قطعة',
    unitFactor: r3(resolved.factor || 1),
    qty: r3(qty),
    qtyInBase: r3(resolved.qtyInBase),
    price: catalogPrice,
    cost: r2(product.cost || 0),
    baseCost: r2(product.cost || 0),
  };
}

function recordStockMove(
  data,
  {
    product,
    warehouseId,
    type,
    qtyDelta,
    note = '',
    ref = '',
    by = 'owner',
    repId = null,
    unit = '',
    unitFactor = 1,
    qtyInUnit = null,
  }
) {
  const prev = getWarehouseStock(product, warehouseId);
  const next = r3(prev + qtyDelta);
  setWarehouseStock(product, warehouseId, next);
  const mv = {
    id: crypto.randomUUID(),
    productId: product.id,
    warehouseId,
    type,
    qty: r3(qtyDelta),
    after: product.stock,
    warehouseAfter: next,
    cost: r2(product.cost || 0),
    note: clean(note, 200),
    ref: clean(ref, 60),
    by: clean(by, 60),
    at: new Date().toISOString(),
    ...(repId ? { repId } : {}),
    ...(unit ? { unit, unitFactor: r3(unitFactor), qtyInUnit: r3(qtyInUnit ?? Math.abs(qtyDelta)) } : {}),
  };
  data.moves.unshift(mv);
  if (data.moves.length > 200_000) data.moves.length = 200_000;
  return mv;
}

// ---- Rep Stock Requests & Rep-to-Rep Transfers ----
// Modularized in src/field-reps-transfers.js; re-exported here for 100% backward compatibility.
export const {
  createRepStockRequest,
  approveRepStockRequest,
  rejectRepStockRequest,
  createRepTransferRequest,
  approveRepTransferRequest,
  rejectRepTransferRequest,
} = createRepTransfers({
  ensureFieldReps,
  getRepById,
  pushRepAlert,
  nextSeq,
  getMainWarehouse,
  normalizeLineWithUnit,
  recordStockMove,
});

// ---- Customer Scoping, Routes & Visits (delegated to field-reps-customers.js) ----
export const {
  getRepCustomerIds,
  listRepCustomers,
  assertCustomerAssignedToRep,
  setRepRoute,
  assignCustomerToRep,
  createRepCustomer,
  recordRepVisit,
} = createRepCustomers({
  ensureFieldReps,
  getRepById,
  clean,
  normPhone,
  fail,
  nextSeq,
});

// ---- Field Rep Sales, Credit Approvals & Collections ----
// Modularized in src/field-reps-sales.js; re-exported here for 100% backward compatibility.
export const { createRepSale, approveRepCreditRequest, rejectRepCreditRequest, recordRepCollection } = createRepSales({
  ensureFieldReps,
  getRepById,
  assertCustomerAssignedToRep,
  normalizeLineWithUnit,
  recordStockMove,
  pushRepAlert,
  nextSeq,
  clean,
  fail,
});

// ---- Rep Returns & Road Expenses ----
// Modularized in src/field-reps-returns.js; re-exported here for 100% backward compatibility.
export const { recordRepReturn, approveRepReturn, rejectRepReturn, recordRepExpense } = createRepReturns({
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
});

// ---- Rep Inventory Breakdown, Period Metrics, Settlements & Owner Dashboard ----
// Modularized in src/field-reps-analytics.js; re-exported here for 100% backward compatibility.
export const {
  getRepInventorySummary,
  computeRepPeriodMetrics,
  previewRepSettlement,
  closeRepSettlement,
  getOwnerRepsDashboard,
} = createRepAnalytics({
  ensureFieldReps,
  getRepById,
  pushRepAlert,
  nextSeq,
  getMainWarehouse,
  getOrCreateMainDamagedWarehouse,
  recordStockMove,
});
