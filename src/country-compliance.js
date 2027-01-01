// Country compliance profiles & multi-currency commercial pricing catalog (Egypt & GCC).
// Decouples currency precision, default VAT rules, tax systems, and regional SaaS/Desktop pricing
// from core sales and accounting logic.

/** @typedef {{
 *   code: string,
 *   nameAr: string,
 *   nameEn: string,
 *   currency: string,
 *   currencyLabelAr: string,
 *   decimals: number,
 *   defaultVatRate: number,
 *   taxSystem: 'ETA' | 'ZATCA' | 'FTA_UAE' | 'GCC_VAT',
 *   timeZone: string,
 *   dialCode: string,
 *   taxIdLabelAr: string,
 *   taxIdPattern: string,
 *   crLabelAr: string,
 *   primaryPaymentGateway: 'paymob' | 'moyasar' | 'tap',
 *   supportedGateways: string[],
 *   dataLawRef: string,
 * }} CountryProfile */

/** @type {Record<string, CountryProfile>} */
export const COUNTRY_PROFILES = Object.freeze({
  EG: {
    code: 'EG',
    nameAr: 'مصر',
    nameEn: 'Egypt',
    currency: 'EGP',
    currencyLabelAr: 'ج.م',
    decimals: 2,
    defaultVatRate: 14,
    taxSystem: 'ETA',
    timeZone: 'Africa/Cairo',
    dialCode: '+20',
    taxIdLabelAr: 'رقم التسجيل الضريبي',
    taxIdPattern: '^\\d{9}$',
    crLabelAr: 'السجل التجاري',
    primaryPaymentGateway: 'paymob',
    supportedGateways: ['paymob', 'manual'],
    dataLawRef: 'قانون حماية البيانات الشخصية المصري رقم 151 لسنة 2020',
  },
  SA: {
    code: 'SA',
    nameAr: 'السعودية',
    nameEn: 'Saudi Arabia',
    currency: 'SAR',
    currencyLabelAr: 'ر.س',
    decimals: 2,
    defaultVatRate: 15,
    taxSystem: 'ZATCA',
    timeZone: 'Asia/Riyadh',
    dialCode: '+966',
    taxIdLabelAr: 'الرقم الضريبي (15 رقم)',
    taxIdPattern: '^3\\d{13}3$',
    crLabelAr: 'السجل التجاري',
    primaryPaymentGateway: 'moyasar',
    supportedGateways: ['moyasar', 'tap', 'manual'],
    dataLawRef: 'نظام حماية البيانات الشخصية السعودي (PDPL)',
  },
  AE: {
    code: 'AE',
    nameAr: 'الإمارات',
    nameEn: 'United Arab Emirates',
    currency: 'AED',
    currencyLabelAr: 'د.إ',
    decimals: 2,
    defaultVatRate: 5,
    taxSystem: 'FTA_UAE',
    timeZone: 'Asia/Dubai',
    dialCode: '+971',
    taxIdLabelAr: 'رقم التسجيل الضريبي (TRN)',
    taxIdPattern: '^100\\d{12}$',
    crLabelAr: 'الرخصة التجارية',
    primaryPaymentGateway: 'tap',
    supportedGateways: ['tap', 'manual'],
    dataLawRef: 'المرسوم بقانون اتحادي لحماية البيانات الشخصية (الإمارات)',
  },
  KW: {
    code: 'KW',
    nameAr: 'الكويت',
    nameEn: 'Kuwait',
    currency: 'KWD',
    currencyLabelAr: 'د.ك',
    decimals: 3,
    defaultVatRate: 0,
    taxSystem: 'GCC_VAT',
    timeZone: 'Asia/Kuwait',
    dialCode: '+965',
    taxIdLabelAr: 'الرقم الضريبي / الترخيص',
    taxIdPattern: '^[A-Za-z0-9-]{4,30}$',
    crLabelAr: 'الترخيص التجاري',
    primaryPaymentGateway: 'tap',
    supportedGateways: ['tap', 'manual'],
    dataLawRef: 'لوائح التجارة الإلكترونية وحماية البيانات (الكويت)',
  },
  QA: {
    code: 'QA',
    nameAr: 'قطر',
    nameEn: 'Qatar',
    currency: 'QAR',
    currencyLabelAr: 'ر.ق',
    decimals: 2,
    defaultVatRate: 0,
    taxSystem: 'GCC_VAT',
    timeZone: 'Asia/Qatar',
    dialCode: '+974',
    taxIdLabelAr: 'الرقم الضريبي',
    taxIdPattern: '^[A-Za-z0-9-]{4,30}$',
    crLabelAr: 'السجل التجاري',
    primaryPaymentGateway: 'tap',
    supportedGateways: ['tap', 'manual'],
    dataLawRef: 'قانون حماية خصوصية البيانات الشخصية (قطر)',
  },
  BH: {
    code: 'BH',
    nameAr: 'البحرين',
    nameEn: 'Bahrain',
    currency: 'BHD',
    currencyLabelAr: 'د.ب',
    decimals: 3,
    defaultVatRate: 10,
    taxSystem: 'GCC_VAT',
    timeZone: 'Asia/Bahrain',
    dialCode: '+973',
    taxIdLabelAr: 'رقم حساب الضريبة (VAT)',
    taxIdPattern: '^2\\d{14}$',
    crLabelAr: 'السجل التجاري',
    primaryPaymentGateway: 'tap',
    supportedGateways: ['tap', 'manual'],
    dataLawRef: 'قانون حماية البيانات الشخصية (البحرين)',
  },
  OM: {
    code: 'OM',
    nameAr: 'عُمان',
    nameEn: 'Oman',
    currency: 'OMR',
    currencyLabelAr: 'ر.ع',
    decimals: 3,
    defaultVatRate: 5,
    taxSystem: 'GCC_VAT',
    timeZone: 'Asia/Muscat',
    dialCode: '+968',
    taxIdLabelAr: 'رقم التسجيل الضريبي (OM)',
    taxIdPattern: '^OM\\d{9,12}$',
    crLabelAr: 'السجل التجاري',
    primaryPaymentGateway: 'tap',
    supportedGateways: ['tap', 'manual'],
    dataLawRef: 'قانون حماية البيانات الشخصية (عُمان)',
  },
});

const REGIONAL_PRICING = Object.freeze({
  EG: {
    currency: 'EGP',
    currencyLabelAr: 'ج.م',
    saas: {
      starter: { monthly: 1200, yearly: 12000, setupFee: 3500 },
      growth: { monthly: 2400, yearly: 24000, setupFee: 5000 },
      enterprise: { monthly: 4900, yearly: 49000, setupFee: 9000 },
    },
    addons: {
      ai: 450,
      eta: 900,
      zatca: 900,
      whatsapp: 500,
      extraBranch: 650,
      extraRep: 350,
    },
    desktop: {
      annualLicense: 6500,
      lifetimeLicense: 16500,
      annualMaintenance: 2500,
      onsiteInstallFee: 3500,
    },
  },
  SA: {
    currency: 'SAR',
    currencyLabelAr: 'ر.س',
    saas: {
      starter: { monthly: 149, yearly: 1490, setupFee: 450 },
      growth: { monthly: 299, yearly: 2990, setupFee: 750 },
      enterprise: { monthly: 599, yearly: 5990, setupFee: 1500 },
    },
    addons: {
      ai: 59,
      eta: 99,
      zatca: 99,
      whatsapp: 69,
      extraBranch: 79,
      extraRep: 49,
    },
    desktop: {
      annualLicense: 1190,
      lifetimeLicense: 2990,
      annualMaintenance: 490,
      onsiteInstallFee: 600,
    },
  },
  AE: {
    currency: 'AED',
    currencyLabelAr: 'د.إ',
    saas: {
      starter: { monthly: 149, yearly: 1490, setupFee: 450 },
      growth: { monthly: 299, yearly: 2990, setupFee: 750 },
      enterprise: { monthly: 599, yearly: 5990, setupFee: 1500 },
    },
    addons: {
      ai: 59,
      eta: 99,
      zatca: 99,
      whatsapp: 69,
      extraBranch: 79,
      extraRep: 49,
    },
    desktop: {
      annualLicense: 1190,
      lifetimeLicense: 2990,
      annualMaintenance: 490,
      onsiteInstallFee: 600,
    },
  },
  DEFAULT: {
    currency: 'USD',
    currencyLabelAr: '$',
    saas: {
      starter: { monthly: 39, yearly: 390, setupFee: 120 },
      growth: { monthly: 79, yearly: 790, setupFee: 200 },
      enterprise: { monthly: 159, yearly: 1590, setupFee: 400 },
    },
    addons: {
      ai: 15,
      eta: 25,
      zatca: 25,
      whatsapp: 18,
      extraBranch: 20,
      extraRep: 12,
    },
    desktop: {
      annualLicense: 299,
      lifetimeLicense: 799,
      annualMaintenance: 129,
      onsiteInstallFee: 150,
    },
  },
});

/** @param {string | undefined | null} input @param {NodeJS.ProcessEnv} [env] */
export function resolveCountryCode(input = '', env = process.env) {
  const candidate = String(input || env.DEFAULT_COUNTRY || 'EG')
    .trim()
    .toUpperCase();
  return Object.prototype.hasOwnProperty.call(COUNTRY_PROFILES, candidate) ? candidate : 'EG';
}

/** @param {string | undefined | null} countryCode @param {NodeJS.ProcessEnv} [env] */
export function getCountryProfile(countryCode = '', env = process.env) {
  return COUNTRY_PROFILES[resolveCountryCode(countryCode, env)];
}

/** @param {number} value @param {string} [countryCode] */
export function roundByCountry(value, countryCode = 'EG') {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const profile = getCountryProfile(countryCode);
  const factor = Math.pow(10, profile.decimals);
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

/** @param {number} value @param {string} [countryCode] @param {string} [locale] */
export function formatMoneyByCountry(value, countryCode = 'EG', locale = 'ar-EG') {
  const profile = getCountryProfile(countryCode);
  const rounded = roundByCountry(value, profile.code);
  const formatted = rounded.toLocaleString(locale, {
    minimumFractionDigits: profile.decimals,
    maximumFractionDigits: profile.decimals,
  });
  return `${formatted} ${profile.currencyLabelAr}`;
}

/** @param {string} [countryCode] @param {NodeJS.ProcessEnv} [env] */
export function getCommercialCatalog(countryCode = '', env = process.env) {
  const profile = getCountryProfile(countryCode, env);
  const pricing =
    profile.code === 'EG'
      ? REGIONAL_PRICING.EG
      : profile.code === 'SA'
        ? REGIONAL_PRICING.SA
        : profile.code === 'AE'
          ? REGIONAL_PRICING.AE
          : REGIONAL_PRICING.DEFAULT;
  return {
    country: profile,
    currency: pricing.currency,
    currencyLabelAr: pricing.currencyLabelAr,
    saas: pricing.saas,
    addons: pricing.addons,
    desktop: pricing.desktop,
    annualDiscountNote: 'اشتراك سنوي يوفّر قيمة شهرين مجاناً (ادفع 10 أشهر واحصل على 12).',
  };
}

/** @param {'ai'|'eta'|'zatca'|'whatsapp'|'extraBranch'|'extraRep'} addonKey @param {string} [countryCode] @param {NodeJS.ProcessEnv} [env] */
export function formatAddonPriceLabel(addonKey, countryCode = '', env = process.env) {
  const catalog = getCommercialCatalog(countryCode, env);
  const amount = catalog.addons[addonKey];
  if (amount == null) return '';
  return `+${amount} ${catalog.currencyLabelAr}/شهر`;
}
