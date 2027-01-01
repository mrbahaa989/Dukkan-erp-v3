// SaaS subscription plans, quotas, and feature entitlements for Dukkan ERP.
import { formatAddonPriceLabel } from './country-compliance.js';
export const SAAS_PLANS = Object.freeze({
  trial: {
    id: 'trial',
    nameAr: 'تجريبية مجانية',
    nameEn: 'Free Trial',
    monthlyPrice: 0,
    yearlyPrice: 0,
    currency: 'EGP',
    trialDays: 14,
    limits: {
      maxProducts: 150,
      maxUsers: 2,
      maxBranches: 1,
      maxMonthlySales: 500,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: false,
      whatsapp: false,
      ai: false,
      remoteLicense: false,
    },
    highlights: ['14 يوم تجربة مجانية كاملة', 'حتى 150 منتج و2 موظفين', '500 فاتورة شهريًا + متجر إلكتروني'],
  },
  starter: {
    id: 'starter',
    nameAr: 'البداية الذكية (Smart)',
    nameEn: 'Smart Core',
    monthlyPrice: 1200,
    yearlyPrice: 12000,
    setupFee: 3500,
    includedBranches: 1,
    extraBranchMonthly: 0,
    extraRepMonthly: 350,
    currency: 'EGP',
    limits: {
      maxProducts: null,
      maxUsers: 5,
      maxBranches: 1,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: false,
      etaAuto: false,
      whatsapp: false,
      ai: false,
      remoteLicense: true,
      multiBranch: false,
      command: false,
      accountantPack: false,
      branchRebalance: false,
      winback: false,
      portal: false,
      apiWebhooks: false,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'فرع واحد وحتى 5 موظفين ومنتجات وفواتير بلا حدود',
      'كاشير أوفلاين + مخزون وتشغيلات + متجر إلكتروني وكوبونات',
      'تدقيق SHA-256 + نسخ احتياطي مشفّر AES-256-GCM (تأسيس: 3,500 ج)',
    ],
  },
  pro: {
    id: 'pro',
    legacy: true,
    nameAr: 'احترافي قديم (Pro)',
    nameEn: 'Pro (Legacy)',
    monthlyPrice: 599,
    yearlyPrice: 5990,
    currency: 'EGP',
    limits: {
      maxProducts: 15000,
      maxUsers: 25,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
    },
    highlights: [
      'حتى 15,000 منتج و25 موظفًا',
      'فواتير شهرية غير محدودة',
      'الفاتورة الإلكترونية + الذكاء الاصطناعي + واتساب',
    ],
  },
  business: {
    id: 'business',
    legacy: true,
    nameAr: 'أعمال قديم (Business)',
    nameEn: 'Business (Legacy)',
    monthlyPrice: 1800,
    yearlyPrice: 18000,
    currency: 'EGP',
    limits: {
      maxProducts: 50000,
      maxUsers: 60,
      maxBranches: 5,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      portal: false,
      apiWebhooks: false,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'حتى 5 فروع و60 موظفًا و50,000 منتج',
      'إرسال تلقائي للضرائب المصرية (v1.0 & v1.2) ومطابقة',
      'صلاحيات مقيدة بالفرع وتدقيق أمني مشفّر',
    ],
  },
  scale: {
    id: 'scale',
    popular: true,
    nameAr: 'النمو والسلاسل (Growth)',
    nameEn: 'Growth & Scale',
    monthlyPrice: 4500,
    yearlyPrice: 45000,
    setupFee: 15000,
    includedBranches: 5,
    extraBranchMonthly: 750,
    extraRepMonthly: 350,
    currency: 'EGP',
    limits: {
      maxProducts: null,
      maxUsers: 40,
      maxBranches: 5,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      branchRebalance: true,
      winback: true,
      portal: true,
      apiWebhooks: true,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'يشمل 5 فروع و40 موظفًا (فرع إضافي: +750 ج/شهر)',
      'المدير المالي + رادار التلاعب + حزمة المحاسب + ETA + واتساب + AI',
      'موازنة الفروع + بوابة B2B + API/Webhooks (تأسيس: 15,000 ج)',
    ],
  },
  enterprise: {
    id: 'enterprise',
    nameAr: 'المؤسسات الكبرى (Enterprise)',
    nameEn: 'Enterprise',
    monthlyPrice: 15000,
    yearlyPrice: 150000,
    setupFee: 45000,
    includedBranches: 25,
    extraBranchMonthly: 600,
    extraRepMonthly: 250,
    currency: 'EGP',
    limits: {
      maxProducts: null,
      maxUsers: null,
      maxBranches: null,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      branchRebalance: true,
      winback: true,
      portal: true,
      apiWebhooks: true,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'يشمل 25 فرعًا ومستخدمين بلا حدود (فرع إضافي: +600 ج/شهر)',
      'ضرائب ETA تلقائية (USB Token / Cloud HSM) + تدقيق وقفل فترات',
      'إدارة أسطول HQ + عزل كامل + SLA هندسي (تأسيس: 45,000 ج)',
    ],
  },
});

export const SAAS_ADDONS = Object.freeze({
  eta: {
    id: 'eta',
    nameAr: 'الربط الضريبي التلقائي (ETA)',
    monthlyPrice: 900,
    unit: 'لكل رقم ضريبي / شهر',
    includedIn: ['scale', 'enterprise'],
  },
  whatsapp: {
    id: 'whatsapp',
    nameAr: 'واتساب الأعمال الرسمي (Cloud API)',
    monthlyPrice: 500,
    unit: 'شهريًا',
    includedIn: ['scale', 'enterprise'],
  },
  ai: {
    id: 'ai',
    nameAr: 'المساعد الذكي ورادار التلاعب',
    monthlyPrice: 450,
    unit: 'شهريًا',
    includedIn: ['scale', 'enterprise'],
  },
  extraRep: {
    id: 'extraRep',
    nameAr: 'مندوب مبيعات نشط (APK + تتبع + تسويات)',
    monthlyPrice: 350,
    enterpriseMonthlyPrice: 250,
    unit: 'لكل مندوب / شهر',
    includedIn: [],
  },
  extraBranch: {
    id: 'extraBranch',
    nameAr: 'فرع / مخزن إضافي',
    monthlyPrice: 750,
    enterpriseMonthlyPrice: 600,
    unit: 'لكل فرع / شهر',
    includedIn: [],
  },
});

export const SETUP_FEES = Object.freeze({
  trial: 0,
  starter: 3500,
  scale: 15000,
  enterprise: 45000,
});

export const SAAS_PLAN_IDS = Object.keys(SAAS_PLANS);

export function getPlan(planId) {
  return SAAS_PLANS[planId] || SAAS_PLANS.trial;
}

export function publicPlansList({ includeLegacy = false } = {}) {
  return SAAS_PLAN_IDS.map((id) => SAAS_PLANS[id]).filter((p) => includeLegacy || !p.legacy);
}

export const GRACE_DAYS = 7;

export function getPlanPriceMinor(planId, billingCycle = 'monthly') {
  const plan = getPlan(planId);
  const egp = billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  return Math.max(0, Math.round(Number(egp || 0) * 100));
}

export function estimateSubscriptionPrice({
  planId = 'scale',
  billingCycle = 'monthly',
  branches = 1,
  reps = 0,
  addons = [],
  includeSetup = true,
} = {}) {
  const safePlanId = SAAS_PLANS[planId] && !SAAS_PLANS[planId].legacy ? planId : 'scale';
  const plan = SAAS_PLANS[safePlanId];
  const cycle = billingCycle === 'yearly' ? 'yearly' : 'monthly';
  const branchCount = Math.max(1, Math.floor(Number(branches) || 1));
  const repCount = Math.max(0, Math.floor(Number(reps) || 0));
  const selectedAddons = Array.isArray(addons) ? addons : [];

  const includedBranches = Number(plan.includedBranches || plan.limits?.maxBranches || 1);
  const extraBranches = safePlanId === 'starter' ? 0 : Math.max(0, branchCount - includedBranches);
  const branchUnit = Number(plan.extraBranchMonthly || 0);
  const repUnit = Number(plan.extraRepMonthly || SAAS_ADDONS.extraRep.monthlyPrice);

  const baseMonthly = Number(plan.monthlyPrice || 0);
  const extraBranchesMonthly = extraBranches * branchUnit;
  const repsMonthly = repCount * repUnit;

  let addonsMonthly = 0;
  const appliedAddons = [];
  for (const id of new Set(selectedAddons)) {
    const addon = SAAS_ADDONS[id];
    if (!addon || id === 'extraBranch' || id === 'extraRep') continue;
    if (addon.includedIn.includes(safePlanId)) continue;
    addonsMonthly += Number(addon.monthlyPrice || 0);
    appliedAddons.push({ id: addon.id, nameAr: addon.nameAr, monthlyPrice: addon.monthlyPrice });
  }

  const totalMonthly = baseMonthly + extraBranchesMonthly + repsMonthly + addonsMonthly;
  const yearlyFactor = 10; // Pay 10 months, get 12 months (2 months free)
  const recurringTotal = cycle === 'yearly' ? totalMonthly * yearlyFactor : totalMonthly;
  const setupFee = includeSetup ? Number(SETUP_FEES[safePlanId] || 0) : 0;

  return {
    planId: safePlanId,
    billingCycle: cycle,
    currency: 'EGP',
    branches: branchCount,
    includedBranches,
    extraBranches,
    reps: repCount,
    baseMonthly,
    extraBranchesMonthly,
    repsMonthly,
    addonsMonthly,
    appliedAddons,
    totalMonthly,
    recurringTotal,
    setupFee,
    firstPaymentTotal: recurringTotal + setupFee,
    annualizedRevenue: totalMonthly * yearlyFactor,
    upgradeRecommended: safePlanId === 'starter' && branchCount > 1,
  };
}

export function isTenantActive(tenant, now = Date.now()) {
  if (!tenant) return { active: false, status: 'missing', readOnly: true, reason: 'المتجر غير موجود.' };
  if (tenant.status === 'suspended') {
    return {
      active: false,
      status: 'suspended',
      readOnly: true,
      softSuspended: false,
      storefrontPaused: true,
      reason: 'تم إيقاف هذا المتجر مؤقتًا. تواصل مع إدارة المنصة لإعادة التفعيل.',
    };
  }
  if (tenant.status === 'cancelled') {
    return {
      active: false,
      status: 'cancelled',
      readOnly: true,
      softSuspended: false,
      storefrontPaused: true,
      reason: 'تم إلغاء اشتراك هذا المتجر. يمكنك تنزيل بياناتك أو إعادة التفعيل.',
    };
  }
  const endIso = tenant.status === 'trialing' ? tenant.trialEndsAt : tenant.currentPeriodEnd;
  const endMs = endIso ? Date.parse(endIso) : NaN;
  if (Number.isFinite(endMs) && endMs <= now) {
    const graceEndMs = endMs + GRACE_DAYS * 864e5;
    if (now < graceEndMs) {
      const graceDaysLeft = Math.max(1, Math.ceil((graceEndMs - now) / 864e5));
      return {
        active: false,
        inGrace: true,
        softSuspended: false,
        readOnly: true,
        storefrontPaused: false,
        status: 'grace_readonly',
        daysLeft: 0,
        graceDaysLeft,
        graceEndsAt: new Date(graceEndMs).toISOString(),
        reason:
          tenant.status === 'trialing'
            ? `انتهت الفترة التجريبية — أنت في فترة سماح للقراءة فقط لمدة ${graceDaysLeft} يوم. جدّد الآن للاستمرار في البيع.`
            : `انتهى اشتراكك — أنت في فترة سماح للقراءة فقط لمدة ${graceDaysLeft} يوم قبل الإيقاف الناعم.`,
      };
    }
    return {
      active: false,
      inGrace: false,
      softSuspended: true,
      readOnly: true,
      storefrontPaused: true,
      status: 'soft_suspended',
      daysLeft: 0,
      graceDaysLeft: 0,
      graceEndsAt: new Date(graceEndMs).toISOString(),
      reason:
        'انتهت فترة السماح وتم إيقاف المتجر إيقافًا ناعمًا مع حفظ كامل بياناتك. جدّد الباقة لإعادة التشغيل الفوري أو نزّل نسختك الاحتياطية.',
    };
  }
  const daysLeft = Number.isFinite(endMs) ? Math.max(0, Math.ceil((endMs - now) / 864e5)) : null;
  return {
    active: true,
    inGrace: false,
    softSuspended: false,
    readOnly: false,
    storefrontPaused: false,
    status: tenant.status,
    daysLeft,
    graceDaysLeft: null,
    graceEndsAt: null,
  };
}

export function computeTenantUsage(data, now = new Date()) {
  const monthPrefix = now.toISOString().slice(0, 7); // YYYY-MM
  const products = (data?.products || []).filter((p) => p && p.active !== false).length;
  const users = (data?.users || []).filter((u) => u && u.active !== false).length;
  const monthlySales = (data?.sales || []).filter(
    (s) => s && typeof s.at === 'string' && s.at.startsWith(monthPrefix)
  ).length;
  const totalSales = (data?.sales || []).length;
  return { products, users, monthlySales, totalSales, month: monthPrefix };
}

/**
 * Checks whether a tenant request is allowed under its subscription status, quotas, and feature flags.
 * Returns null if allowed, or { status, error, code } if blocked.
 */
export function checkPlanAccess(tenant, data, method, pathname, now = Date.now()) {
  const sub = isTenantActive(tenant, now);
  const plan = getPlan(tenant?.plan);
  const isRead = method === 'GET' || method === 'HEAD';
  const isBillingOrExport = /^\/api\/(saas|backup|backups|session|logout|password|settings|license)/.test(pathname);

  if (!sub.active && !isRead && !isBillingOrExport) {
    return { status: 402, code: sub.status || 'subscription_inactive', error: sub.reason };
  }

  const tenantAddons = new Set(Array.isArray(tenant?.addons) ? tenant.addons : []);
  const hasFeature = (key) => Boolean(plan.features[key] || tenantAddons.has(key));

  const countryCode = tenant?.country || data?.settings?.country || '';

  // Feature gates
  if (pathname.startsWith('/api/ai/') && !hasFeature('ai')) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `ميزة الذكاء الاصطناعي متاحة بدءًا من باقة النمو والسلاسل (Growth) أو كإضافة (${formatAddonPriceLabel('ai', countryCode)}). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname.startsWith('/api/eta/') && !isRead && !hasFeature('eta')) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `ربط الفاتورة الإلكترونية متاح بدءًا من باقة النمو والسلاسل (Growth) أو كإضافة (${formatAddonPriceLabel('eta', countryCode)}). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname === '/api/whatsapp/send' && method === 'POST' && !hasFeature('whatsapp')) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `إرسال رسائل واتساب الرسمي متاح بدءًا من باقة النمو والسلاسل (Growth) أو كإضافة (${formatAddonPriceLabel('whatsapp', countryCode)}). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname.startsWith('/api/enterprise/portal/') && !isRead && !plan.features.portal) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `بوابة العملاء والموردين متاحة بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (
    (pathname.startsWith('/api/enterprise/api-keys') || pathname.startsWith('/api/enterprise/webhooks')) &&
    !isRead &&
    !plan.features.apiWebhooks
  ) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `مفاتيح الـ API والـ Webhooks الموقعة متاحة بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname === '/api/command/branches/transfer' && !isRead && !plan.features.branchRebalance) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `التحويل التلقائي وموازنة الفروع متاح بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname === '/api/command/winback/campaign' && !isRead && !plan.features.winback) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `حملات استرجاع العملاء الآلية متاحة بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }

  // Quota gates (only on creation mutations)
  if (method === 'POST' && data) {
    const usage = computeTenantUsage(data, new Date(now));
    const activeBranches = (data?.warehouses || []).filter((w) => w && w.active !== false).length;
    if (
      (pathname === '/api/warehouses' || pathname === '/api/erp/inventory/warehouses') &&
      plan.limits.maxBranches != null &&
      activeBranches >= plan.limits.maxBranches
    ) {
      return {
        status: 402,
        code: 'quota_branches',
        error: `وصلت إلى الحد الأقصى للفروع (${plan.limits.maxBranches}) في باقة ${plan.nameAr}. قم بالترقية لإضافة المزيد.`,
      };
    }
    if (pathname === '/api/products' && plan.limits.maxProducts != null && usage.products >= plan.limits.maxProducts) {
      return {
        status: 402,
        code: 'quota_products',
        error: `وصلت إلى الحد الأقصى للمنتجات (${plan.limits.maxProducts}) في باقة ${plan.nameAr}. قم بالترقية لإضافة المزيد.`,
      };
    }
    if (pathname === '/api/users' && plan.limits.maxUsers != null && usage.users >= plan.limits.maxUsers) {
      return {
        status: 402,
        code: 'quota_users',
        error: `وصلت إلى الحد الأقصى للموظفين (${plan.limits.maxUsers}) في باقة ${plan.nameAr}. قم بالترقية لإضافة المزيد.`,
      };
    }
    if (
      pathname === '/api/sales' &&
      plan.limits.maxMonthlySales != null &&
      usage.monthlySales >= plan.limits.maxMonthlySales
    ) {
      return {
        status: 402,
        code: 'quota_monthly_sales',
        error: `وصلت إلى الحد الأقصى لفواتير الشهر (${plan.limits.maxMonthlySales}) في باقة ${plan.nameAr}. قم بالترقية للمتابعة.`,
      };
    }
  }

  return null;
}
