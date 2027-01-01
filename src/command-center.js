// Dukkan Executive Command Center Engine (Zero-External-Key, Exact Piaster Math):
// 1. Smart CFO Engine (cashflow forecast, break-even meter, margin bleeders, dead stock)
// 2. Branch Rebalance & Daily Reconciliation Hub (leaderboard + smart transfer suggestions)
// 3. Win-Back & Loyalty Campaign Engine (RFM segments, 1-click coupon, WhatsApp templates)
// 4. Accountant Pack & Accounting Period Close Lock (trial balance, P&L, VAT, ETA, CSV BOM)
// 5. Fraud & Loss Prevention Radar (deterministic 0-100 risk score per staff & branch)
// 6. Zero-Error Integrity & Reconciliation Auditor (piaster-level invariants + audit chain)
// 7. 3-Step Self-Onboarding Industry Templates
import crypto from 'node:crypto';
import { send, readJson } from './http.js';
import { round2, round3 } from './money.js';
import { recordAudit } from './audit-shifts.js';
import { loadDemoProfile, syncDemoBooks } from './demo-data.js';
import { ensureCommerce } from './commerce.js';
import { createCommandAudit } from './command-center-audit.js';
import { createCommandEngines } from './command-center-engines.js';
import { ensureWarehouses, getWarehouseStock, setWarehouseStock } from './warehouses.js';

const DAY_MS = 864e5;
const MONTH_RE = /^\d{4}-\d{2}$/;

function csvCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function ensureCommandState(data) {
  if (!Array.isArray(data.lockedPeriods)) data.lockedPeriods = [];
  if (!Array.isArray(data.winbackCampaigns)) data.winbackCampaigns = [];
  if (!Array.isArray(data.coupons)) data.coupons = [];
  if (!Array.isArray(data.transfers)) data.transfers = [];
  if (!data.onboarding || typeof data.onboarding !== 'object') {
    data.onboarding = {
      completed: Boolean(data.products?.length || data.sales?.length),
      template: '',
      completedAt: null,
      step: 1,
    };
  }
}

/** Check if a given ISO timestamp or YYYY-MM-DD falls inside a locked accounting month. */
export function isPeriodLocked(data, isoOrDate, dayOf) {
  if (!Array.isArray(data.lockedPeriods) || !data.lockedPeriods.length) return null;
  let month = '';
  try {
    const s = String(isoOrDate || '');
    month = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(0, 7) : dayOf(s || new Date().toISOString()).slice(0, 7);
  } catch {
    return null;
  }
  return data.lockedPeriods.find((lp) => lp && lp.active !== false && lp.month === month) || null;
}

/** Returns an HTTP error descriptor if the accounting month is closed, otherwise null. */
export function checkPeriodLock(data, isoOrDate, dayOf) {
  const hit = isPeriodLocked(data, isoOrDate, dayOf);
  if (!hit) return null;
  return {
    status: 423,
    code: 'period_locked',
    error: `الفترة المحاسبية (${hit.month}) مقفلة للمحاسب القانوني ولا يمكن تعديلها أو إضافة عمليات فيها. افتح القفل من مركز القرار التنفيذي أولًا.`,
  };
}

export const INDUSTRY_TEMPLATES = Object.freeze({
  supermarket: {
    id: 'supermarket',
    title: 'سوبر ماركت وهايبر وموازين',
    subtitle: 'أصناف بالقطعة والوزن، باركود ميزان EAN-13، عروض أسبوعية، ومراقبة نواقص',
    businessType: 'supermarket',
    salesModes: ['piece', 'weight', 'retail', 'wholesale', 'delivery'],
    categories: ['بقالة', 'ألبان وأجبان', 'خضار وفاكهة', 'مشروبات', 'منظفات', 'مجمدات', 'عناية شخصية'],
    units: ['قطعة', 'كيلو', 'جرام', 'عبوة', 'كرتونة', 'لتر'],
    demoProfile: 'supermarket',
    taxRate: 14,
  },
  wholesale: {
    id: 'wholesale',
    title: 'جملة وموزعين ومندوبين',
    subtitle: 'أسعار جملة وقطاعي، آجل وسقف ائتمان، بوابة عملاء وموردين، وتتبع مناديب',
    businessType: 'wholesale',
    salesModes: ['piece', 'weight', 'wholesale', 'delivery'],
    categories: ['مواد غذائية جملة', 'منظفات جملة', 'مشروبات جملة', 'تعبئة وتغليف', 'بضائع متنوعة'],
    units: ['قطعة', 'دستة', 'كرتونة', 'شوال', 'كيلو', 'طن'],
    demoProfile: 'supermarket',
    taxRate: 14,
  },
  restaurant: {
    id: 'restaurant',
    title: 'مطعم وكافيه ومطبخ',
    subtitle: 'طلبات صالة وتيك أواي ودليفري، شاشة مطبخ، إضافات، ومراقبة هدر',
    businessType: 'restaurant',
    salesModes: ['dine_in', 'takeaway', 'delivery'],
    categories: ['وجبات رئيسية', 'مشويات', 'مقبلات', 'مشروبات ساخنة', 'مشروبات باردة', 'حلويات', 'إضافات'],
    units: ['طبق', 'وجبة', 'كوب', 'قطعة', 'لتر'],
    demoProfile: 'restaurant',
    taxRate: 14,
  },
  pharmacy_retail: {
    id: 'pharmacy_retail',
    title: 'تجارة عامة وصيدليات وتجزئة',
    subtitle: 'أكواد SKU فريدة، تتبع صلاحية وتشغيلات، فواتير B2B/B2C، وولاء عملاء',
    businessType: 'pharmacy',
    salesModes: ['piece', 'retail', 'delivery'],
    categories: ['منتجات رئيسية', 'عناية شخصية', 'مكملات', 'مستلزمات يومية', 'عروض خاصة'],
    units: ['علبة', 'شريط', 'زجاجة', 'قطعة', 'عبوة'],
    demoProfile: 'retail_electronics',
    taxRate: 14,
  },
});

export function createCommandCenter({
  data,
  save,
  flush,
  clean,
  dayOf,
  today,
  getDataVersion = () => 0,
  books = null,
  onTransfer = null,
}) {
  ensureCommandState(data);
  const cache = new Map();

  function cached(key, fn) {
    const fullKey = `${getDataVersion()}|${today()}|${key}`;
    const hit = cache.get(fullKey);
    if (hit) return hit;
    const val = fn();
    if (cache.size > 64) cache.clear();
    cache.set(fullKey, val);
    return val;
  }

  function invalidateCache() {
    cache.clear();
  }

  // ------------------------------------------------------------------ 1-3. Smart CFO, Branch Rebalance & Win-Back Engines
  const { computeCfo, computeBranches, computeWinback } = createCommandEngines({
    data,
    dayOf,
    today,
    cached,
  });

  // ------------------------------------------------------------------ 4-6. Accountant Pack, Radar & Integrity Auditor
  const { computeAccountantPack, computeRadar, computeIntegrity } = createCommandAudit({
    data,
    dayOf,
    today,
    cached,
    isPeriodLocked,
  });

  // ------------------------------------------------------------------ HTTP Handler
  async function handle(req, res, url, p, method, who) {
    if (!p.startsWith('/api/command/')) return false;
    ensureCommandState(data);
    const isOwner = who === 'owner';

    if (p === '/api/command/onboarding' && method === 'GET') {
      return send(res, 200, {
        onboarding: data.onboarding,
        templates: Object.values(INDUSTRY_TEMPLATES),
        hasData: Boolean((data.products || []).length || (data.sales || []).length),
        businessName: data.settings?.businessName || '',
        taxRate: data.settings?.taxRate ?? 14,
        branches: (data.warehouses || []).filter((w) => w.active !== false),
      });
    }

    if (p === '/api/command/onboarding/apply' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه تشغيل معالج الإعداد.' });
      const b = await readJson(req);
      const tpl = INDUSTRY_TEMPLATES[String(b.templateId || 'supermarket')] || INDUSTRY_TEMPLATES.supermarket;
      if (b.businessName) data.settings.businessName = clean(b.businessName, 80);
      if (b.phone !== undefined) data.settings.phone = clean(b.phone, 30);
      if (b.taxId !== undefined) data.settings.taxId = clean(String(b.taxId).replace(/\D/g, ''), 12);
      if (b.taxRate != null && b.taxRate !== '') data.settings.taxRate = Math.max(0, Math.min(30, round2(b.taxRate)));
      data.settings.businessType = tpl.businessType;
      data.settings.salesModes = [...tpl.salesModes];
      data.settings.categories = [
        ...new Set([...(data.settings.categories || []).filter((x) => x && x !== 'عام'), ...tpl.categories]),
      ];
      data.settings.units = [...new Set([...(data.settings.units || []), ...tpl.units])];

      // Optional initial branches (preserve existing IDs if a single default warehouse exists with no sales)
      const branchNames = Array.isArray(b.branches)
        ? b.branches
            .map((x) => clean(x, 60))
            .filter(Boolean)
            .slice(0, 10)
        : [];
      if (branchNames.length) {
        if (!Array.isArray(data.warehouses)) data.warehouses = [];
        if (!data.warehouses.length) {
          data.warehouses = branchNames.map((name, i) => ({
            id: `wh-${crypto.randomUUID().slice(0, 8)}`,
            name,
            code: `BR${i + 1}`,
            active: true,
            createdAt: new Date().toISOString(),
          }));
        } else if (data.warehouses.length === 1 && !(data.sales || []).length) {
          data.warehouses[0].name = branchNames[0];
          const existing = new Set(data.warehouses.map((w) => w.name));
          for (let i = 1; i < branchNames.length; i++) {
            const name = branchNames[i];
            if (existing.has(name)) continue;
            existing.add(name);
            data.warehouses.push({
              id: `wh-${crypto.randomUUID().slice(0, 8)}`,
              name,
              code: `BR${data.warehouses.length + 1}`,
              active: true,
              createdAt: new Date().toISOString(),
            });
          }
        }
      }
      if (b.loadDemo && tpl.demoProfile && !(data.products || []).length) {
        loadDemoProfile(data, tpl.demoProfile);
        ensureCommerce(data);
        if (books) syncDemoBooks(data, books);
      }
      data.onboarding = { completed: true, template: tpl.id, completedAt: new Date().toISOString(), step: 3 };
      recordAudit(data, {
        action: 'onboarding.complete',
        entity: 'system',
        entityId: tpl.id,
        actor: req.actor || 'owner',
        after: { template: tpl.id, loadDemo: Boolean(b.loadDemo) },
      });
      invalidateCache();
      flush();
      return send(res, 200, { ok: true, onboarding: data.onboarding, template: tpl.id });
    }

    if (!isOwner && !(req.perms || []).includes('reports') && !(req.perms || []).includes('accounting')) {
      return send(res, 403, { error: 'هذه اللوحة مخصصة للمالك أو المدير المالي فقط.' });
    }

    if (p === '/api/command/cfo' && method === 'GET') {
      return send(res, 200, computeCfo());
    }
    if (p === '/api/command/branches' && method === 'GET') {
      return send(res, 200, computeBranches());
    }
    if (p === '/api/command/branches/transfer' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه تنفيذ تحويل المخزون.' });
      const b = await readJson(req);
      const qty = round3(Number(b.qty));
      if (!Number.isFinite(qty) || qty <= 0) return send(res, 400, { error: 'الكمية يجب أن تكون أكبر من صفر.' });
      ensureWarehouses(data, data.settings?.lang || 'ar');
      const prod = (data.products || []).find((x) => x.id === b.productId);
      if (!prod) return send(res, 400, { error: 'المنتج غير موجود.' });
      const fromWh = (data.warehouses || []).find((w) => w.id === b.fromId && w.active !== false);
      const toWh = (data.warehouses || []).find((w) => w.id === b.toId && w.active !== false);
      if (!fromWh || !toWh || fromWh.id === toWh.id) return send(res, 400, { error: 'اختر فرعين مختلفين.' });
      const fromStock = getWarehouseStock(prod, fromWh.id);
      if (fromStock < qty) return send(res, 400, { error: `الرصيد في ${fromWh.name} غير كافٍ (${fromStock}).` });
      const toStock = getWarehouseStock(prod, toWh.id);
      setWarehouseStock(prod, fromWh.id, round3(fromStock - qty));
      setWarehouseStock(prod, toWh.id, round3(toStock + qty));
      const nowIso = new Date().toISOString();
      const tr = {
        id: crypto.randomUUID(),
        productId: prod.id,
        productName: prod.name,
        fromId: fromWh.id,
        fromName: fromWh.name,
        toId: toWh.id,
        toName: toWh.name,
        qty,
        actor: req.actor || 'owner',
        at: nowIso,
        status: 'completed',
      };
      data.transfers.push(tr);
      if (!Array.isArray(data.moves)) data.moves = [];
      data.moves.unshift(
        {
          id: crypto.randomUUID(),
          productId: prod.id,
          type: 'transfer_out',
          warehouseId: fromWh.id,
          toWarehouseId: toWh.id,
          qty: round3(-qty),
          cost: round2(prod.cost || 0),
          note: `تحويل مركز القرار إلى ${toWh.name}`,
          by: req.actor || 'owner',
          at: nowIso,
        },
        {
          id: crypto.randomUUID(),
          productId: prod.id,
          type: 'transfer_in',
          warehouseId: toWh.id,
          fromWarehouseId: fromWh.id,
          qty: round3(qty),
          cost: round2(prod.cost || 0),
          note: `تحويل مركز القرار من ${fromWh.name}`,
          by: req.actor || 'owner',
          at: nowIso,
        }
      );
      recordAudit(data, {
        action: 'branch.transfer',
        entity: 'transfer',
        entityId: tr.id,
        actor: req.actor || 'owner',
        after: tr,
      });
      if (typeof onTransfer === 'function') /** @type {any} */ (onTransfer)(tr);
      invalidateCache();
      save();
      return send(res, 201, { ok: true, transfer: tr });
    }

    if (p === '/api/command/winback' && method === 'GET') {
      return send(res, 200, computeWinback());
    }
    if (p === '/api/command/winback/campaign' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه إطلاق حملات الاسترجاع.' });
      const b = await readJson(req);
      const segment = ['atRisk', 'dormant', 'vip'].includes(b.segment) ? b.segment : 'atRisk';
      const discountPct = Math.max(1, Math.min(50, round2(b.discountPct || 10)));
      const validDays = Math.max(1, Math.min(60, Math.floor(Number(b.validDays) || 7)));
      const code = `WB-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${Math.round(discountPct)}`;
      const expiresAt = new Date(Date.now() + validDays * DAY_MS).toISOString();
      ensureCommerce(data);
      const coupon = {
        id: crypto.randomUUID(),
        code,
        type: 'percent',
        value: discountPct,
        active: true,
        expiresAt,
        minOrder: 0,
        uses: 0,
        maxUses: 500,
        createdAt: new Date().toISOString(),
      };
      data.coupons.unshift(coupon);
      const wb = computeWinback();
      const targetCount = wb.segments[segment]?.count || 0;
      const biz = data.settings?.businessName || 'متجرنا';
      const message = `أهلًا! وحشتنا في ${biz}. جهزنا لك خصم ${discountPct}% بكود: ${code} صالح لمدة ${validDays} أيام.`;
      const camp = {
        id: crypto.randomUUID(),
        name: clean(b.name || `حملة استرجاع ${segment}`, 80),
        segment,
        code,
        discountPct,
        validDays,
        targetCount,
        expiresAt,
        message,
        createdAt: new Date().toISOString(),
        actor: req.actor || 'owner',
      };
      data.winbackCampaigns.unshift(camp);
      recordAudit(data, {
        action: 'winback.campaign.create',
        entity: 'campaign',
        entityId: camp.id,
        actor: req.actor || 'owner',
        after: { code, segment, discountPct },
      });
      invalidateCache();
      save();
      return send(res, 201, { ok: true, campaign: camp, coupon });
    }

    if (p === '/api/command/accountant' && method === 'GET') {
      const pack = computeAccountantPack(url.searchParams.get('month') || '');
      if (url.searchParams.get('export') === 'csv') {
        const lines = [
          ['البند', 'القيمة'].map(csvCell).join(','),
          ['الشهر المحاسبي', pack.month].map(csvCell).join(','),
          ['الحالة', pack.locked ? 'مقفلة' : 'مفتوحة'].map(csvCell).join(','),
          ['عدد الفواتير', pack.summary.invoiceCount].map(csvCell).join(','),
          ['صافي المبيعات (بدون ضريبة)', pack.summary.netRevenue].map(csvCell).join(','),
          ['ضريبة القيمة المضافة', pack.summary.vatOutput].map(csvCell).join(','),
          ['إجمالي الخصومات', pack.summary.discounts].map(csvCell).join(','),
          ['تكلفة البضاعة المباعة', pack.summary.cogs].map(csvCell).join(','),
          ['مجمل الربح', pack.summary.grossProfit].map(csvCell).join(','),
          ['المصروفات', pack.summary.expenses].map(csvCell).join(','),
          ['صافي الربح', pack.summary.netProfit].map(csvCell).join(','),
          ['إجمالي المرتجعات', pack.summary.refundsTotal].map(csvCell).join(','),
          ['فواتير ETA المقبولة/المرسلة', pack.eta.accepted].map(csvCell).join(','),
          ['فواتير ETA المعلقة', pack.eta.pending].map(csvCell).join(','),
          ['فواتير ETA المرفوضة', pack.eta.rejected].map(csvCell).join(','),
        ];
        return send(res, 200, '\ufeff' + lines.join('\r\n'), {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="accountant-pack-${pack.month}.csv"`,
        });
      }
      return send(res, 200, pack);
    }

    if (p === '/api/command/accountant/lock' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه قفل الفترة المحاسبية.' });
      const b = await readJson(req);
      const month = MONTH_RE.test(b.month || '') ? b.month : '';
      if (!month) return send(res, 400, { error: 'اختر شهرًا صحيحًا بصيغة YYYY-MM.' });
      const existing = data.lockedPeriods.find((x) => x.month === month);
      if (existing) {
        existing.active = true;
        existing.lockedAt = new Date().toISOString();
        existing.lockedBy = req.actor || 'owner';
      } else
        data.lockedPeriods.unshift({
          month,
          active: true,
          lockedAt: new Date().toISOString(),
          lockedBy: req.actor || 'owner',
          note: clean(b.note || '', 120),
        });
      recordAudit(data, {
        action: 'period.lock',
        entity: 'period',
        entityId: month,
        actor: req.actor || 'owner',
        after: { month },
      });
      invalidateCache();
      flush();
      return send(res, 200, { ok: true, month, locked: true });
    }

    if (p === '/api/command/accountant/unlock' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه فتح الفترة المحاسبية.' });
      const b = await readJson(req);
      const month = MONTH_RE.test(b.month || '') ? b.month : '';
      const existing = data.lockedPeriods.find((x) => x.month === month);
      if (!existing) return send(res, 404, { error: 'الفترة غير مقفلة.' });
      existing.active = false;
      existing.unlockedAt = new Date().toISOString();
      existing.unlockedBy = req.actor || 'owner';
      recordAudit(data, {
        action: 'period.unlock',
        entity: 'period',
        entityId: month,
        actor: req.actor || 'owner',
        after: { month, reason: clean(b.reason || '', 120) },
      });
      invalidateCache();
      flush();
      return send(res, 200, { ok: true, month, locked: false });
    }

    if (p === '/api/command/radar' && method === 'GET') {
      return send(res, 200, computeRadar());
    }
    if (p === '/api/command/integrity' && method === 'GET') {
      return send(res, 200, computeIntegrity());
    }

    return send(res, 404, { error: 'المسار غير موجود.' });
  }

  return {
    handle,
    invalidateCache,
    computeCfo,
    computeBranches,
    computeWinback,
    computeAccountantPack,
    computeRadar,
    computeIntegrity,
    checkPeriodLock: (isoOrDate) => checkPeriodLock(data, isoOrDate, dayOf),
  };
}
