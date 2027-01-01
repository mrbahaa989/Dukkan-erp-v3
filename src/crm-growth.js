// Professional Revenue-Driving CRM Engine (offline-ready, zero external deps).
// Provides RFM customer segmentation, Customer 360°, Market Basket cross-sell,
// opt-out-safe WhatsApp campaigns with quiet-hours & ROI attribution, follow-up
// tasks, tiered loyalty ledger, and daily Next Best Actions for shop owners.
import crypto from 'node:crypto';
import { round2 as r2 } from './money.js';
import { dayIn, hourIn, resolveShopTimeZone } from './day.js';
import { createCrmGrowthAnalytics } from './crm-growth-analytics.js';

const DAY_MS = 86_400_000;

export const CRM_SEGMENTS = [
  { key: 'vip', label: 'VIP كبار العملاء', tone: 'good' },
  { key: 'loyal', label: 'مخلص متكرر', tone: 'good' },
  { key: 'new', label: 'عميل جديد', tone: 'info' },
  { key: 'regular', label: 'نشط عادي', tone: 'info' },
  { key: 'at_risk', label: 'معرّض للفقد', tone: 'warn' },
  { key: 'dormant', label: 'خامل', tone: 'off' },
  { key: 'debtor', label: 'عليه مستحقات', tone: 'bad' },
];

export const LOYALTY_TIERS = [
  { key: 'platinum', label: 'بلاتيني', minSpend: 10000, multiplier: 2, tone: 'good' },
  { key: 'gold', label: 'ذهبي', minSpend: 4000, multiplier: 1.5, tone: 'warn' },
  { key: 'silver', label: 'فضي', minSpend: 1000, multiplier: 1.2, tone: 'info' },
  { key: 'bronze', label: 'برونزي', minSpend: 0, multiplier: 1, tone: 'off' },
];

export const CAMPAIGN_TEMPLATES = [
  {
    key: 'winback_at_risk',
    title: 'استعادة العملاء المعرّضين للفقد',
    segment: 'at_risk',
    body: 'أهلاً {{name}} 👋 وحشتنا في {{shop}}! جهّزنالك عرض خاص بمناسبة عودتك. استخدم الكود {{coupon}} في زيارتك الجاية أو اطلب مباشرة على الواتساب. للإلغاء أرسل: إيقاف',
  },
  {
    key: 'vip_exclusive',
    title: 'عرض حصري لعملاء VIP',
    segment: 'vip',
    body: 'شكراً لثقتك الدائمة في {{shop}} يا {{name}} ⭐ لك أولوية خاصة وخصم حصري بكود {{coupon}} قبل أي حد تاني. يسعدنا خدمتك دائماً! للإلغاء أرسل: إيقاف',
  },
  {
    key: 'dormant_revive',
    title: 'تنشيط العملاء الخاملين',
    segment: 'dormant',
    body: 'مساء الخير {{name}}! بقالنا فترة ما شوفناكش في {{shop}}. وصلنا أصناف جديدة بأسعار ممتازة + هدية خصم بكود {{coupon}}. ننتظرك! للإلغاء أرسل: إيقاف',
  },
  {
    key: 'quote_followup',
    title: 'متابعة عروض الأسعار',
    segment: 'all',
    body: 'أهلاً {{name}}، بنتابع معاك بخصوص عرض السعر الأخير من {{shop}}. لو محتاج أي تعديل في الكميات أو الأصناف إحنا جاهزين فوراً! للإلغاء أرسل: إيقاف',
  },
  {
    key: 'friendly_collect',
    title: 'تذكير ودي بالمستحقات',
    segment: 'debtor',
    body: 'أهلاً {{name}}، تذكير لطيف من {{shop}} بخصوص الرصيد المتبقي على الحساب ({{balance}}). لو تحب تسدد كاش أو إنستاباي أو محفظة إحنا في الخدمة.',
  },
  {
    key: 'welcome_new',
    title: 'ترحيب وشكر بعد أول شراء',
    segment: 'new',
    body: 'نوّرتنا في {{shop}} يا {{name}} 🎉 شكراً على زيارتك الأولى. كود {{coupon}} هيكون خصم ترحيبي على طلبك الجاي! للإلغاء أرسل: إيقاف',
  },
];

export const DEFAULT_CRM_SETTINGS = {
  quietStartHour: 10,
  quietEndHour: 21,
  weeklyCap: 2,
  attributionDays: 14,
  referralBonusPoints: 50,
};

function normDigits(v) {
  return String(v ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function normalizePhoneKey(phone) {
  const digits = normDigits(phone).replace(/\D/g, '');
  if (digits.length < 8) return '';
  return digits.slice(-9);
}

export function ensureCrmGrowthState(data) {
  if (!data || typeof data !== 'object') return data;
  if (!Array.isArray(data.parties)) data.parties = [];
  if (!Array.isArray(data.sales)) data.sales = [];
  if (!Array.isArray(data.products)) data.products = [];
  if (!Array.isArray(data.deals)) data.deals = [];
  if (!Array.isArray(data.quotes)) data.quotes = [];
  if (!Array.isArray(data.interactions)) data.interactions = [];
  if (!Array.isArray(data.batches)) data.batches = [];
  if (!Array.isArray(data.whatsappOptOuts)) data.whatsappOptOuts = [];
  if (!Array.isArray(data.crmTasks)) data.crmTasks = [];
  if (!Array.isArray(data.crmCampaigns)) data.crmCampaigns = [];
  if (!Array.isArray(data.crmConsents)) data.crmConsents = [];
  if (!Array.isArray(data.crmLoyaltyLedger)) data.crmLoyaltyLedger = [];
  if (!Array.isArray(data.crmReferrals)) data.crmReferrals = [];
  if (!data.settings || typeof data.settings !== 'object') data.settings = {};
  data.settings.crm = { ...DEFAULT_CRM_SETTINGS, ...(data.settings.crm || {}) };
  return data;
}

export function resolveLoyaltyTier(totalSpend) {
  const spend = Number(totalSpend) || 0;
  for (const tier of LOYALTY_TIERS) {
    if (spend >= tier.minSpend) return tier;
  }
  return LOYALTY_TIERS[LOYALTY_TIERS.length - 1];
}

function makeReferralCode(party) {
  const cleanId = String(party?.id || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-4)
    .toUpperCase();
  const seed = String(party?.code || cleanId || 'REF')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  return `DK-${seed.slice(-6)}${cleanId.slice(-2) || '01'}`;
}

export function isCustomerOptedOut(data, { partyId = '', phone = '' } = {}) {
  ensureCrmGrowthState(data);
  const party = partyId ? data.parties.find((p) => p.id === partyId) : null;
  const key = normalizePhoneKey(phone || party?.phone || '');
  if (key) {
    const waBlocked = data.whatsappOptOuts.some((entry) => normalizePhoneKey(entry) === key);
    if (waBlocked) return true;
  }
  const consent = data.crmConsents.find(
    (c) => (partyId && c.partyId === partyId) || (key && c.phoneKey && c.phoneKey === key)
  );
  return Boolean(consent && consent.marketingConsent === false);
}

export function setCustomerConsent(data, { partyId = '', phone = '', marketingConsent, reason = '', actor = 'owner' }) {
  ensureCrmGrowthState(data);
  const party = partyId ? data.parties.find((p) => p.id === partyId) : null;
  const rawPhone = String(phone || party?.phone || '').trim();
  const phoneKey = normalizePhoneKey(rawPhone);
  if (!partyId && !phoneKey) {
    return { error: 'يرجى تحديد العميل أو رقم هاتف صحيح', status: 400 };
  }
  const allowed = Boolean(marketingConsent);
  const nowIso = new Date().toISOString();
  let rec = data.crmConsents.find(
    (c) => (partyId && c.partyId === partyId) || (phoneKey && c.phoneKey && c.phoneKey === phoneKey)
  );
  if (!rec) {
    rec = {
      id: crypto.randomUUID(),
      partyId: party?.id || partyId || '',
      phone: rawPhone,
      phoneKey,
      marketingConsent: allowed,
      reason: String(reason || '').slice(0, 200),
      updatedAt: nowIso,
      updatedBy: actor,
    };
    data.crmConsents.unshift(rec);
  } else {
    rec.partyId = rec.partyId || party?.id || partyId || '';
    rec.phone = rawPhone || rec.phone;
    rec.phoneKey = phoneKey || rec.phoneKey;
    rec.marketingConsent = allowed;
    rec.reason = String(reason || (allowed ? 'موافقة العميل' : 'طلب إيقاف')).slice(0, 200);
    rec.updatedAt = nowIso;
    rec.updatedBy = actor;
  }

  if (!allowed) {
    if (rawPhone && !data.whatsappOptOuts.some((e) => normalizePhoneKey(e) === phoneKey)) {
      data.whatsappOptOuts.push(rawPhone);
    }
    // Immediately cancel pending/scheduled campaign recipients for this customer.
    for (const camp of data.crmCampaigns) {
      for (const r of camp.recipients || []) {
        const matchParty = partyId && r.partyId === partyId;
        const matchPhone = phoneKey && normalizePhoneKey(r.phone) === phoneKey;
        if ((matchParty || matchPhone) && (r.status === 'queued' || r.status === 'scheduled')) {
          r.status = 'opted_out';
          r.note = 'تم الإلغاء تلقائياً بسبب طلب إيقاف الرسائل';
        }
      }
    }
  } else if (phoneKey) {
    data.whatsappOptOuts = data.whatsappOptOuts.filter((e) => normalizePhoneKey(e) !== phoneKey);
  }

  return { consent: rec };
}

export function applyWhatsAppOptOut(data, fromPhone) {
  ensureCrmGrowthState(data);
  const phoneKey = normalizePhoneKey(fromPhone);
  if (!phoneKey) return { optedOut: false, matchedParties: 0 };
  const matches = data.parties.filter((p) => p.type === 'customer' && normalizePhoneKey(p.phone) === phoneKey);
  if (matches.length) {
    for (const p of matches) {
      setCustomerConsent(data, {
        partyId: p.id,
        phone: fromPhone,
        marketingConsent: false,
        reason: 'إلغاء اشتراك تلقائي عبر واتساب',
        actor: 'whatsapp-webhook',
      });
    }
  } else {
    setCustomerConsent(data, {
      phone: fromPhone,
      marketingConsent: false,
      reason: 'إلغاء اشتراك تلقائي عبر واتساب',
      actor: 'whatsapp-webhook',
    });
  }
  return { optedOut: true, matchedParties: matches.length };
}

export function isWithinQuietHours(data, now = Date.now()) {
  ensureCrmGrowthState(data);
  const tz = resolveShopTimeZone(data);
  const start = Number(data.settings.crm.quietStartHour ?? 10);
  const end = Number(data.settings.crm.quietEndHour ?? 21);
  const hour = hourIn(tz, now);
  return hour >= start && hour < end;
}

function countWeeklySends(data, partyId, phoneKey, nowMs) {
  const since = nowMs - 7 * DAY_MS;
  let count = 0;
  for (const camp of data.crmCampaigns) {
    if (!camp.createdAt) continue;
    const campMs = Date.parse(camp.createdAt);
    if (!Number.isFinite(campMs) || campMs < since) continue;
    for (const r of camp.recipients || []) {
      if (!['sent', 'queued', 'scheduled', 'ready_link'].includes(r.status)) continue;
      if ((partyId && r.partyId === partyId) || (phoneKey && normalizePhoneKey(r.phone) === phoneKey)) {
        count += 1;
      }
    }
  }
  return count;
}

function dayDiff(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.round((b - a) / DAY_MS);
}

// ---- Analytics (delegated to crm-growth-analytics.js) ----
export const { computeRfmSegments, computeCrossSellPairs, getCustomer360, getNextBestActions } =
  createCrmGrowthAnalytics({
    ensureCrmGrowthState,
    resolveLoyaltyTier,
    makeReferralCode,
    isCustomerOptedOut,
    CRM_SEGMENTS,
  });

export function renderCampaignMessage(
  template,
  { name = 'عميلنا العزيز', shop = 'دكان', coupon = '', balance = '' } = {}
) {
  return String(template || '')
    .replaceAll('{{name}}', name || 'عميلنا العزيز')
    .replaceAll('{{shop}}', shop || 'دكان')
    .replaceAll('{{coupon}}', coupon || '')
    .replaceAll('{{balance}}', balance ? String(r2(balance)) : '');
}

export function createCampaign(data, payload = {}, actor = 'owner', now = Date.now()) {
  ensureCrmGrowthState(data);
  const title = String(payload.title || '')
    .trim()
    .slice(0, 120);
  const body = String(payload.body || '')
    .trim()
    .slice(0, 600);
  const segment = String(payload.segment || 'all').trim();
  const couponCode = String(payload.couponCode || '')
    .trim()
    .toUpperCase()
    .slice(0, 32);
  const forceOutsideQuiet = Boolean(payload.scheduleOnly);

  if (!title) return { error: 'اكتب عنوان الحملة', status: 400 };
  if (!body) return { error: 'اكتب نص الرسالة', status: 400 };

  const rfm = computeRfmSegments(data, now);
  const candidates = segment === 'all' ? rfm.customers : rfm.customers.filter((c) => c.segment === segment);
  const weeklyCap = Math.max(1, Number(data.settings.crm.weeklyCap || 2));
  const inWindow = isWithinQuietHours(data, now);
  const shopName = data.settings.businessName || 'دكان';
  const nowIso = new Date(now).toISOString();

  const recipients = [];
  const excluded = { optedOut: 0, weeklyCapped: 0, noPhone: 0 };

  for (const c of candidates) {
    if (c.optedOut) {
      excluded.optedOut += 1;
      continue;
    }
    const phoneKey = normalizePhoneKey(c.phone);
    if (!phoneKey) {
      excluded.noPhone += 1;
      continue;
    }
    if (countWeeklySends(data, c.id, phoneKey, now) >= weeklyCap) {
      excluded.weeklyCapped += 1;
      continue;
    }
    recipients.push({
      partyId: c.id,
      name: c.name,
      phone: c.phone,
      segment: c.segment,
      message: renderCampaignMessage(body, {
        name: c.name,
        shop: shopName,
        coupon: couponCode,
        balance: c.balance,
      }),
      status: inWindow && !forceOutsideQuiet ? 'ready_link' : 'scheduled',
      sentAt: nowIso,
    });
  }

  const camp = {
    id: crypto.randomUUID(),
    title,
    segment,
    templateKey: String(payload.templateKey || '').slice(0, 40),
    couponCode,
    body,
    status: inWindow && !forceOutsideQuiet ? 'active' : 'scheduled_quiet_hours',
    quietHoursApplied: !inWindow,
    recipients,
    excluded,
    createdAt: nowIso,
    sentAt: nowIso,
    createdBy: actor,
    attributionDays: Math.max(1, Number(data.settings.crm.attributionDays || 14)),
  };

  data.crmCampaigns.unshift(camp);
  return { campaign: { ...camp, roi: computeCampaignRoi(data, camp) } };
}

export function computeCampaignRoi(data, campaign) {
  ensureCrmGrowthState(data);
  const startMs = Date.parse(campaign.sentAt || campaign.createdAt || '');
  const endMs = Number.isFinite(startMs)
    ? startMs + Number(campaign.attributionDays || 14) * DAY_MS
    : Date.now() + DAY_MS;
  const targetedIds = new Set((campaign.recipients || []).map((r) => r.partyId).filter(Boolean));
  const code = String(campaign.couponCode || '')
    .trim()
    .toUpperCase();

  let attributedOrders = 0;
  let attributedRevenue = 0;
  const convertedSet = new Set();

  for (const s of data.sales) {
    if (s.refunded) continue;
    const saleMs = Date.parse(s.at || '');
    if (Number.isFinite(startMs) && (!Number.isFinite(saleMs) || saleMs < startMs || saleMs > endMs)) continue;
    const matchedCoupon = Boolean(
      code &&
      String(s.couponCode || '')
        .trim()
        .toUpperCase() === code
    );
    const matchedParty = Boolean(s.partyId && targetedIds.has(s.partyId));
    if (!matchedCoupon && !matchedParty) continue;
    attributedOrders += 1;
    attributedRevenue = r2(attributedRevenue + (Number(s.total) || 0));
    if (s.partyId) convertedSet.add(s.partyId);
  }

  const targetedCount = (campaign.recipients || []).length;
  return {
    targetedCount,
    convertedCustomers: convertedSet.size,
    conversionRate: targetedCount ? r2((convertedSet.size / targetedCount) * 100) : 0,
    attributedOrders,
    attributedRevenue,
    avgOrderValue: attributedOrders ? r2(attributedRevenue / attributedOrders) : 0,
  };
}

export function recordLoyaltyEntry(
  data,
  { partyId, delta, kind = 'adjust', ref = '', note = '', actor = 'owner', idempotencyKey = '' }
) {
  ensureCrmGrowthState(data);
  const party = data.parties.find((p) => p.id === partyId);
  if (!party) return { error: 'العميل غير موجود', status: 404 };
  const amount = Math.trunc(Number(delta) || 0);
  if (!amount) return { error: 'عدد النقاط يجب ألا يكون صفراً', status: 400 };
  if (idempotencyKey && data.crmLoyaltyLedger.some((l) => l.idempotencyKey === idempotencyKey)) {
    const existing = data.crmLoyaltyLedger.find((l) => l.idempotencyKey === idempotencyKey);
    return { entry: existing, duplicate: true, balanceAfter: Number(party.points) || 0 };
  }
  const current = Math.max(0, Math.trunc(Number(party.points) || 0));
  const next = current + amount;
  if (next < 0) {
    return { error: `رصيد النقاط غير كافٍ (المتاح: ${current})`, status: 400, code: 'insufficient_points' };
  }
  party.points = next;
  const entry = {
    id: crypto.randomUUID(),
    partyId,
    kind,
    delta: amount,
    balanceAfter: next,
    ref: String(ref || '').slice(0, 60),
    note: String(note || '').slice(0, 200),
    actor,
    idempotencyKey: String(idempotencyKey || '').slice(0, 100),
    at: new Date().toISOString(),
  };
  data.crmLoyaltyLedger.unshift(entry);
  return { entry, balanceAfter: next };
}

/**
 * @param {any} data
 * @param {any} [b]
 * @param {string} [actor]
 * @param {any} [existing]
 */
export function saveCrmTask(data, b = {}, actor = 'owner', existing = null) {
  ensureCrmGrowthState(data);
  const title = String(b.title ?? existing?.title ?? '')
    .trim()
    .slice(0, 140);
  if (!title) return { error: 'اكتب عنوان المهمة', status: 400 };
  if (b.partyId && !data.parties.some((p) => p.id === b.partyId)) {
    return { error: 'العميل غير موجود', status: 400 };
  }
  const allowedKinds = ['call', 'whatsapp', 'visit', 'collect', 'quote'];
  const kind = allowedKinds.includes(b.kind) ? b.kind : existing?.kind || 'call';
  const status = ['open', 'done'].includes(b.status) ? b.status : existing?.status || 'open';
  const dueDate = String(b.dueDate ?? existing?.dueDate ?? dayIn(resolveShopTimeZone(data), Date.now())).slice(0, 10);

  /** @type {any} */
  const task = existing || {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    createdBy: actor,
  };
  Object.assign(task, {
    title,
    partyId: b.partyId !== undefined ? String(b.partyId || '') : task.partyId || '',
    kind,
    dueDate,
    status,
    note: String(b.note ?? task.note ?? '').slice(0, 300),
    outcome: String(b.outcome ?? task.outcome ?? '').slice(0, 300),
    updatedAt: new Date().toISOString(),
    completedAt: status === 'done' ? task.completedAt || new Date().toISOString() : null,
  });
  if (!existing) data.crmTasks.unshift(task);
  return { task };
}

export function getGrowthOverview(data, now = Date.now()) {
  ensureCrmGrowthState(data);
  const rfm = computeRfmSegments(data, now);
  const tz = resolveShopTimeZone(data);
  const today = dayIn(tz, now);
  const nonRefunded = data.sales.filter((s) => !s.refunded);
  const totalSalesVal = r2(nonRefunded.reduce((s, x) => s + (Number(x.total) || 0), 0));
  const avgOrderValue = nonRefunded.length ? r2(totalSalesVal / nonRefunded.length) : 0;

  const attributedSaleIds = new Set();
  let totalAttributedRevenue = 0;
  for (const camp of data.crmCampaigns) {
    const startMs = Date.parse(camp.sentAt || camp.createdAt || '');
    const endMs = Number.isFinite(startMs) ? startMs + Number(camp.attributionDays || 14) * DAY_MS : now + DAY_MS;
    const targetedIds = new Set((camp.recipients || []).map((r) => r.partyId).filter(Boolean));
    const code = String(camp.couponCode || '')
      .trim()
      .toUpperCase();
    for (const s of nonRefunded) {
      if (attributedSaleIds.has(s.id)) continue;
      const saleMs = Date.parse(s.at || '');
      if (Number.isFinite(startMs) && (!Number.isFinite(saleMs) || saleMs < startMs || saleMs > endMs)) continue;
      const matchedCoupon = Boolean(
        code &&
        String(s.couponCode || '')
          .trim()
          .toUpperCase() === code
      );
      const matchedParty = Boolean(s.partyId && targetedIds.has(s.partyId));
      if (!matchedCoupon && !matchedParty) continue;
      attributedSaleIds.add(s.id);
      totalAttributedRevenue = r2(totalAttributedRevenue + (Number(s.total) || 0));
    }
  }
  const campaignsWithRoi = data.crmCampaigns;
  const openTasksToday = data.crmTasks.filter((t) => t.status !== 'done' && (!t.dueDate || t.dueDate <= today)).length;
  const stuckDeals = data.deals.filter((d) => {
    if (['won', 'lost'].includes(d.stage)) return false;
    const stageDay = dayIn(tz, d.stageAt || d.updatedAt || d.createdAt || now);
    return dayDiff(stageDay, today) >= 7;
  }).length;

  return {
    asOfDay: today,
    timeZone: tz,
    kpis: {
      repeatRate: rfm.summary.repeatRate,
      avgOrderValue,
      vipCount: rfm.summary.vipCount,
      atRiskCount: rfm.summary.atRiskCount,
      atRiskRevenue: rfm.summary.atRiskRevenue,
      optedOutCount: rfm.summary.optedOutCount,
      openTasksToday,
      stuckDeals,
      campaignsCount: campaignsWithRoi.length,
      attributedCampaignRevenue: totalAttributedRevenue,
    },
    settings: data.settings.crm,
    withinQuietHours: isWithinQuietHours(data, now),
    segments: rfm.segments,
    nextBestActions: getNextBestActions(data, now),
    crossSellPairs: computeCrossSellPairs(data, { limit: 6, now }),
    templates: CAMPAIGN_TEMPLATES,
    tiers: LOYALTY_TIERS,
  };
}
