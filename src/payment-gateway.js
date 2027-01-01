// Unified payment gateway adapter across Egypt (Paymob) and GCC (Moyasar, Tap) + manual fallback.
// Keeps provider secrets strictly server-side and verifies webhook signatures using timing-safe HMAC.
import crypto from 'node:crypto';
import { getPaymobConfig } from './saas-paymob.js';
import { getCountryProfile } from './country-compliance.js';

/**
 * Constant-time HMAC verification helper for webhook authenticity checks.
 * @param {string | Buffer} rawBody
 * @param {string | undefined | null} receivedSig
 * @param {string | undefined | null} secret
 * @param {'sha256' | 'sha512'} [algorithm]
 */
export function verifyHmacSignature(rawBody, receivedSig, secret, algorithm = 'sha256') {
  const sig = String(receivedSig || '')
    .trim()
    .replace(/^sha256=|^sha512=/i, '');
  const key = String(secret || '').trim();
  if (!sig || !key) return false;
  const expected = crypto
    .createHmac(algorithm, key)
    .update(rawBody ?? '')
    .digest('hex');
  const a = Buffer.from(sig.toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** @param {NodeJS.ProcessEnv} [env] */
export function getMoyasarConfig(env = process.env) {
  const secretKey = String(env.MOYASAR_SECRET_KEY || '').trim();
  const publishableKey = String(env.MOYASAR_PUBLISHABLE_KEY || '').trim();
  const webhookSecret = String(env.MOYASAR_WEBHOOK_SECRET || '').trim();
  const missing = [];
  if (!secretKey) missing.push('MOYASAR_SECRET_KEY');
  if (!publishableKey) missing.push('MOYASAR_PUBLISHABLE_KEY');
  if (!webhookSecret) missing.push('MOYASAR_WEBHOOK_SECRET');
  return {
    id: 'moyasar',
    label: 'Moyasar (السعودية — مدى / Apple Pay / بطاقات)',
    baseUrl: 'https://api.moyasar.com/v1',
    secretKeyConfigured: Boolean(secretKey),
    publishableKey,
    webhookSecretConfigured: Boolean(webhookSecret),
    configured: missing.length === 0,
    missing,
  };
}

/** @param {NodeJS.ProcessEnv} [env] */
export function getTapConfig(env = process.env) {
  const secretKey = String(env.TAP_SECRET_KEY || '').trim();
  const publicKey = String(env.TAP_PUBLIC_KEY || '').trim();
  const webhookSecret = String(env.TAP_WEBHOOK_SECRET || '').trim();
  const missing = [];
  if (!secretKey) missing.push('TAP_SECRET_KEY');
  if (!publicKey) missing.push('TAP_PUBLIC_KEY');
  if (!webhookSecret) missing.push('TAP_WEBHOOK_SECRET');
  return {
    id: 'tap',
    label: 'Tap Payments (الخليج — SAR / AED / KWD / BHD / QAR / OMR)',
    baseUrl: 'https://api.tap.company/v2',
    secretKeyConfigured: Boolean(secretKey),
    publicKey,
    webhookSecretConfigured: Boolean(webhookSecret),
    configured: missing.length === 0,
    missing,
  };
}

/** @param {string | Buffer} rawBody @param {string | undefined | null} signature @param {NodeJS.ProcessEnv} [env] */
export function verifyMoyasarWebhook(rawBody, signature, env = process.env) {
  return verifyHmacSignature(rawBody, signature, env.MOYASAR_WEBHOOK_SECRET, 'sha256');
}

/** @param {string | Buffer} rawBody @param {string | undefined | null} signature @param {NodeJS.ProcessEnv} [env] */
export function verifyTapWebhook(rawBody, signature, env = process.env) {
  return verifyHmacSignature(rawBody, signature, env.TAP_WEBHOOK_SECRET, 'sha256');
}

/** @param {string} [countryCode] @param {NodeJS.ProcessEnv} [env] */
export function listPaymentGatewaysForCountry(countryCode = 'EG', env = process.env) {
  const profile = getCountryProfile(countryCode, env);
  const paymob = getPaymobConfig(env);
  const moyasar = getMoyasarConfig(env);
  const tap = getTapConfig(env);
  const all = {
    paymob: {
      id: 'paymob',
      label: 'Paymob (مصر)',
      configured: paymob.configured,
      webhookPath: '/api/saas/webhooks/paymob',
    },
    moyasar: {
      id: 'moyasar',
      label: moyasar.label,
      configured: moyasar.configured,
      webhookPath: '/api/saas/webhooks/moyasar',
    },
    tap: {
      id: 'tap',
      label: tap.label,
      configured: tap.configured,
      webhookPath: '/api/saas/webhooks/tap',
    },
    manual: {
      id: 'manual',
      label: 'تحويل بنكي / إنستاباي / محفظة إلكترونية',
      configured: true,
      webhookPath: null,
    },
  };
  return profile.supportedGateways.map((id) => all[id]).filter(Boolean);
}

/** @param {string} [preferred] @param {string} [countryCode] @param {NodeJS.ProcessEnv} [env] */
export function resolvePaymentGateway(preferred = '', countryCode = 'EG', env = process.env) {
  const options = listPaymentGatewaysForCountry(countryCode, env);
  if (preferred) {
    const match = options.find((g) => g.id === preferred && g.configured);
    if (match) return match;
  }
  return options.find((g) => g.id !== 'manual' && g.configured) || options.find((g) => g.id === 'manual');
}

/**
 * Build a standardized gateway intent contract (amount in minor units + currency + idempotency key).
 * @param {{
 *   gatewayId: string,
 *   amount: number,
 *   countryCode?: string,
 *   orderRef: string,
 *   description?: string,
 *   callbackUrl?: string,
 * }} input
 */
export function buildPaymentIntentPayload(input) {
  const profile = getCountryProfile(input.countryCode || 'EG');
  const multiplier = Math.pow(10, profile.decimals);
  const minorAmount = Math.max(0, Math.round(Number(input.amount || 0) * multiplier));
  return {
    gatewayId: input.gatewayId,
    currency: profile.currency,
    decimals: profile.decimals,
    minorAmount,
    orderRef: String(input.orderRef || '').trim(),
    idempotencyKey: `dk_${input.gatewayId}_${String(input.orderRef || '').trim()}`,
    description: String(input.description || 'Dukkan ERP Subscription').slice(0, 180),
    callbackUrl: String(input.callbackUrl || '').trim(),
  };
}
