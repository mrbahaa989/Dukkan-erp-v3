import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  COUNTRY_PROFILES,
  resolveCountryCode,
  getCountryProfile,
  roundByCountry,
  formatMoneyByCountry,
  getCommercialCatalog,
  formatAddonPriceLabel,
} from '../src/country-compliance.js';
import {
  ZATCA_ROOT_PIH,
  nextZatcaChainState,
  computeZatcaInvoiceHash,
  buildZatcaPhase2QrTlv,
  decodeZatcaQrTlv,
  buildZatcaWorkflowPlan,
  buildZatcaUblXml,
  getZatcaReadiness,
} from '../src/zatca.js';
import {
  verifyHmacSignature,
  verifyMoyasarWebhook,
  verifyTapWebhook,
  listPaymentGatewaysForCountry,
  resolvePaymentGateway,
  buildPaymentIntentPayload,
} from '../src/payment-gateway.js';
import {
  getEmailConfig,
  isEmailConfigured,
  escapeEmailHtml,
  buildTransactionalEmailHtml,
  sendTransactionalEmail,
} from '../src/email-notifier.js';
import { checkPlanAccess } from '../src/saas-plans.js';
import { checkIntegrationsReadiness } from '../src/integrations-readiness.js';

test('country-compliance: supports Egypt & GCC currencies, decimals, VAT, and regional pricing', () => {
  assert.equal(resolveCountryCode('sa'), 'SA');
  assert.equal(resolveCountryCode('unknown'), 'EG');
  assert.equal(COUNTRY_PROFILES.EG.defaultVatRate, 14);
  assert.equal(COUNTRY_PROFILES.SA.defaultVatRate, 15);
  assert.equal(COUNTRY_PROFILES.AE.defaultVatRate, 5);
  assert.equal(COUNTRY_PROFILES.KW.decimals, 3);
  assert.equal(roundByCountry(12.3456, 'KW'), 12.346);
  assert.equal(roundByCountry(12.3456, 'SA'), 12.35);
  assert.match(formatMoneyByCountry(100, 'SA', 'en-US'), /100\.00 ر\.س/);

  const egCat = getCommercialCatalog('EG');
  const saCat = getCommercialCatalog('SA');
  assert.equal(egCat.currency, 'EGP');
  assert.equal(saCat.currency, 'SAR');
  assert.equal(saCat.saas.starter.yearly, saCat.saas.starter.monthly * 10);
  assert.equal(getCountryProfile('AE').taxSystem, 'FTA_UAE');
  assert.equal(formatAddonPriceLabel('ai', 'SA'), '+59 ر.س/شهر');
  assert.equal(formatAddonPriceLabel('ai', 'EG'), '+450 ج.م/شهر');
});

test('saas-plans: feature-locked messages reflect tenant country currency dynamically', () => {
  const saLocked = checkPlanAccess(
    { plan: 'starter', status: 'active', country: 'SA' },
    { products: [], users: [], sales: [], warehouses: [] },
    'POST',
    '/api/ai/ask'
  );
  assert.ok(saLocked);
  assert.equal(saLocked.status, 403);
  assert.match(saLocked.error, /ر\.س/);

  const egLocked = checkPlanAccess(
    { plan: 'starter', status: 'active', country: 'EG' },
    { products: [], users: [], sales: [], warehouses: [] },
    'POST',
    '/api/eta/submit'
  );
  assert.ok(egLocked);
  assert.match(egLocked.error, /ج\.م/);
});

test('zatca: builds UBL 2.1 XML safely, chains ICV/PIH, classifies B2B vs B2C, and encodes Phase 2 TLV QR', () => {
  const first = nextZatcaChainState(null);
  assert.equal(first.icv, 1);
  assert.equal(first.pih, ZATCA_ROOT_PIH);

  const b2bPlan = buildZatcaWorkflowPlan({ buyerVatNumber: '300123456700003' });
  assert.equal(b2bPlan.workflow, 'clearance');
  assert.equal(b2bPlan.invoiceSubtype, '0100000');

  const b2cPlan = buildZatcaWorkflowPlan({});
  assert.equal(b2cPlan.workflow, 'reporting');
  assert.equal(b2cPlan.slaHours, 24);
  assert.equal(b2cPlan.invoiceSubtype, '0200000');

  const built = buildZatcaUblXml(
    {
      id: 'INV-1001',
      issueDate: '2027-01-01',
      issueTime: '12:00:00',
      currency: 'SAR',
      taxRate: 15,
      buyerName: 'شركة <اختبار> & شركاه',
      buyerVatNumber: '300123456700003',
      items: [{ name: 'قهوة "عربية" <فاخرة>', qty: 2, unitPrice: 50 }],
    },
    { name: 'متجر النخيل', vatNumber: '310123456700003', city: 'الرياض', crNumber: '1010101010' },
    first
  );
  assert.equal(built.taxExclusive, 100);
  assert.equal(built.taxAmount, 15);
  assert.equal(built.taxInclusive, 115);
  assert.equal(built.hash, computeZatcaInvoiceHash(built.xml));
  assert.match(built.xml, /شركة &lt;اختبار&gt; &amp; شركاه/);
  assert.doesNotMatch(built.xml, /<اختبار>/);

  const second = nextZatcaChainState({ icv: first.icv, lastHash: built.hash });
  assert.equal(second.icv, 2);
  assert.equal(second.pih, built.hash);

  const qr = buildZatcaPhase2QrTlv({
    sellerName: 'متجر النخيل',
    vatNumber: '310123456700003',
    timestampIso: '2027-01-01T12:00:00Z',
    totalWithVat: 115,
    vatTotal: 15,
    invoiceHash: built.hash,
    signatureBase64: Buffer.from('sig-demo').toString('base64'),
    publicKeyBase64: Buffer.from('pub-demo').toString('base64'),
  });
  const decoded = decodeZatcaQrTlv(qr);
  assert.equal(decoded[1].toString('utf8'), 'متجر النخيل');
  assert.equal(decoded[2].toString('utf8'), '310123456700003');
  assert.equal(decoded[4].toString('utf8'), '115.00');
  assert.equal(decoded[5].toString('utf8'), '15.00');
  assert.equal(decoded[6].toString('utf8'), built.hash);
  assert.ok(decoded[7]);
  assert.ok(decoded[8]);

  assert.equal(getZatcaReadiness({}).status, 'unconfigured');
  assert.equal(
    getZatcaReadiness({
      ZATCA_ENVIRONMENT: 'simulation',
      ZATCA_CSID: 'c',
      ZATCA_SECRET: 's',
      ZATCA_PRIVATE_KEY_PEM: 'k',
      ZATCA_VAT_NUMBER: '310123456700003',
    }).status,
    'ready'
  );
});

test('payment-gateway: routes Egypt/GCC gateways, verifies timing-safe HMAC, and formats minor units', () => {
  const raw = '{"id":"pay_1","status":"paid"}';
  const secret = 'whsec_test_12345';
  const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');

  assert.equal(verifyHmacSignature(raw, sig, secret, 'sha256'), true);
  assert.equal(verifyHmacSignature(raw, `sha256=${sig}`, secret, 'sha256'), true);
  assert.equal(verifyHmacSignature(raw, 'bad-sig', secret, 'sha256'), false);
  assert.equal(verifyMoyasarWebhook(raw, sig, { MOYASAR_WEBHOOK_SECRET: secret }), true);
  assert.equal(verifyTapWebhook(raw, sig, { TAP_WEBHOOK_SECRET: secret }), true);

  assert.deepEqual(
    listPaymentGatewaysForCountry('EG', {}).map((g) => g.id),
    ['paymob', 'manual']
  );
  assert.deepEqual(
    listPaymentGatewaysForCountry('SA', {}).map((g) => g.id),
    ['moyasar', 'tap', 'manual']
  );
  assert.equal(resolvePaymentGateway('', 'SA', {}).id, 'manual');
  assert.equal(
    resolvePaymentGateway('', 'SA', {
      MOYASAR_SECRET_KEY: 'sk',
      MOYASAR_PUBLISHABLE_KEY: 'pk',
      MOYASAR_WEBHOOK_SECRET: 'wh',
    }).id,
    'moyasar'
  );

  assert.equal(
    buildPaymentIntentPayload({ gatewayId: 'tap', amount: 10.5, countryCode: 'KW', orderRef: 'o1' }).minorAmount,
    10500
  );
  assert.equal(
    buildPaymentIntentPayload({ gatewayId: 'moyasar', amount: 299, countryCode: 'SA', orderRef: 'o2' }).minorAmount,
    29900
  );
});

test('email-notifier: escapes HTML safely, handles unconfigured mode, and dispatches Resend payloads', async () => {
  assert.equal(isEmailConfigured({}), false);
  assert.equal(getEmailConfig({}).provider, 'none');
  assert.equal(escapeEmailHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');

  const html = buildTransactionalEmailHtml({
    title: 'فاتورة <تجريبية>',
    bodyLines: ['مرحباً <b>أحمد</b>'],
    ctaLabel: 'عرض الفاتورة',
    ctaUrl: 'javascript:alert(1)',
  });
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /&lt;تجريبية&gt;/);

  assert.deepEqual(await sendTransactionalEmail({ to: 'a@b.com', subject: 'Hi', html, env: {} }), {
    ok: false,
    code: 'unconfigured',
    missing: ['EMAIL_FROM', 'RESEND_API_KEY | POSTMARK_SERVER_TOKEN'],
  });

  let calledUrl = '';
  const sent = await sendTransactionalEmail({
    to: 'owner@shop.example',
    subject: 'Welcome',
    html,
    env: { EMAIL_FROM: 'noreply@dukkan.example', RESEND_API_KEY: 're_test_key' },
    fetchImpl: async (url) => {
      calledUrl = String(url);
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(sent.ok, true);
  assert.equal(sent.provider, 'resend');
  assert.equal(calledUrl, 'https://api.resend.com/emails');
});

test('integrations-readiness: reports Egypt, GCC (ZATCA/Moyasar/Tap), and Email without exposing secrets', () => {
  const report = checkIntegrationsReadiness({
    PAYMOB_SECRET_KEY: 'top_secret_value_should_not_leak',
    ZATCA_CSID: 'csid_secret_value',
  });
  const ids = report.items.map((i) => i.id);
  assert.ok(ids.includes('zatca'));
  assert.ok(ids.includes('gcc_payments'));
  assert.ok(ids.includes('email'));
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /top_secret_value_should_not_leak/);
  assert.doesNotMatch(serialized, /csid_secret_value/);
});
