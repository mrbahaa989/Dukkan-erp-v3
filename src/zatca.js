// ZATCA Phase 2 (Fatoora) core builder & readiness inspector for Saudi Arabia (KSA).
// Implements UBL 2.1 XML generation, monotonic ICV/PIH SHA-256 hash chaining, Phase 1/2 TLV QR
// encoding/decoding, and B2B clearance vs B2C reporting workflow classification.
// Pure node:crypto — zero external dependencies.
import crypto from 'node:crypto';

// Official ZATCA root Previous Invoice Hash (base64 of SHA-256('0') hex string).
export const ZATCA_ROOT_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

export const ZATCA_ENDPOINTS = Object.freeze({
  sandbox: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal',
  simulation: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation',
  production: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core',
});

/** @param {unknown} value */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** @param {string | Buffer} xml */
export function computeZatcaInvoiceHash(xml) {
  return crypto.createHash('sha256').update(xml).digest('base64');
}

/** @param {{ icv?: number, lastHash?: string } | null | undefined} prev */
export function nextZatcaChainState(prev) {
  const prevIcv = Number(prev?.icv) > 0 ? Math.floor(Number(prev?.icv)) : 0;
  const pih = String(prev?.lastHash || '').trim() || ZATCA_ROOT_PIH;
  return {
    icv: prevIcv + 1,
    pih,
  };
}

/** @param {number} tag @param {string | Buffer} value */
export function encodeTlvField(tag, value) {
  const valBuf = Buffer.isBuffer(value) ? value : Buffer.from(String(value ?? ''), 'utf8');
  if (valBuf.length > 255) {
    throw new Error(`ZATCA TLV tag ${tag} exceeds 255 bytes`);
  }
  return Buffer.concat([Buffer.from([tag, valBuf.length]), valBuf]);
}

/**
 * Build ZATCA Phase 1 (tags 1-5) or Phase 2 (tags 1-9) TLV QR payload encoded in Base64.
 * @param {{
 *   sellerName: string,
 *   vatNumber: string,
 *   timestampIso: string,
 *   totalWithVat: number | string,
 *   vatTotal: number | string,
 *   invoiceHash?: string,
 *   signatureBase64?: string,
 *   publicKeyBase64?: string,
 *   stampSignatureBase64?: string,
 * }} input
 */
export function buildZatcaPhase2QrTlv(input) {
  const totalStr = Number(input.totalWithVat || 0).toFixed(2);
  const vatStr = Number(input.vatTotal || 0).toFixed(2);
  const parts = [
    encodeTlvField(1, input.sellerName),
    encodeTlvField(2, input.vatNumber),
    encodeTlvField(3, input.timestampIso),
    encodeTlvField(4, totalStr),
    encodeTlvField(5, vatStr),
  ];
  if (input.invoiceHash) parts.push(encodeTlvField(6, input.invoiceHash));
  if (input.signatureBase64) parts.push(encodeTlvField(7, input.signatureBase64));
  if (input.publicKeyBase64) parts.push(encodeTlvField(8, Buffer.from(input.publicKeyBase64, 'base64')));
  if (input.stampSignatureBase64) parts.push(encodeTlvField(9, Buffer.from(input.stampSignatureBase64, 'base64')));
  return Buffer.concat(parts).toString('base64');
}

/** @param {string} base64 */
export function decodeZatcaQrTlv(base64) {
  const buf = Buffer.from(String(base64 || ''), 'base64');
  /** @type {Record<number, Buffer>} */
  const out = {};
  let idx = 0;
  while (idx + 2 <= buf.length) {
    const tag = buf[idx];
    const len = buf[idx + 1];
    idx += 2;
    if (idx + len > buf.length) break;
    out[tag] = buf.subarray(idx, idx + len);
    idx += len;
  }
  return out;
}

/**
 * Determine ZATCA processing mode: B2B standard requires real-time clearance,
 * while B2C simplified must be reported within 24 hours of issuance.
 * @param {{ buyerVatNumber?: string, kind?: string }} invoice
 */
export function buildZatcaWorkflowPlan(invoice = {}) {
  const isB2B = Boolean(String(invoice.buyerVatNumber || '').trim()) || invoice.kind === 'standard';
  return {
    invoiceSubtype: isB2B ? '0100000' : '0200000',
    category: isB2B ? 'standard_b2b' : 'simplified_b2c',
    workflow: isB2B ? 'clearance' : 'reporting',
    slaHours: isB2B ? 0 : 24,
    endpointPath: isB2B ? '/invoices/clearance/single' : '/invoices/reporting/single',
  };
}

/**
 * Build a minimal UBL 2.1 XML skeleton ready for ZATCA XAdES/CSID signing & compliance checks.
 * @param {{
 *   id: string,
 *   uuid?: string,
 *   issueDate: string,
 *   issueTime: string,
 *   currency?: string,
 *   typeCode?: '388' | '381' | '383',
 *   buyerName?: string,
 *   buyerVatNumber?: string,
 *   kind?: string,
 *   taxRate?: number,
 *   items: Array<{ name: string, qty: number, unitPrice: number }>,
 * }} invoice
 * @param {{
 *   name: string,
 *   vatNumber: string,
 *   crNumber?: string,
 *   city?: string,
 *   street?: string,
 *   postalCode?: string,
 *   countryCode?: string,
 * }} seller
 * @param {{ icv: number, pih: string }} chain
 */
export function buildZatcaUblXml(invoice, seller, chain) {
  const currency = escapeXml(invoice.currency || 'SAR');
  const uuid = escapeXml(invoice.uuid || crypto.randomUUID());
  const typeCode = invoice.typeCode || '388';
  const plan = buildZatcaWorkflowPlan(invoice);
  const taxRate = Number.isFinite(Number(invoice.taxRate)) ? Number(invoice.taxRate) : 15;
  const lineTotals = (invoice.items || []).map((it) => {
    const qty = Number(it.qty || 0);
    const price = Number(it.unitPrice || 0);
    const ext = Math.round(qty * price * 100) / 100;
    const tax = Math.round(ext * (taxRate / 100) * 100) / 100;
    return { ...it, qty, price, ext, tax };
  });
  const taxExclusive = Math.round(lineTotals.reduce((s, l) => s + l.ext, 0) * 100) / 100;
  const taxAmount = Math.round(lineTotals.reduce((s, l) => s + l.tax, 0) * 100) / 100;
  const taxInclusive = Math.round((taxExclusive + taxAmount) * 100) / 100;
  const country = escapeXml(seller.countryCode || 'SA');

  const linesXml = lineTotals
    .map(
      (l, i) => `  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">${l.qty.toFixed(2)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${currency}">${l.ext.toFixed(2)}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${currency}">${l.tax.toFixed(2)}</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="${currency}">${(l.ext + l.tax).toFixed(2)}</cbc:RoundingAmount>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${escapeXml(l.name)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${taxRate > 0 ? 'S' : 'Z'}</cbc:ID>
        <cbc:Percent>${taxRate.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${currency}">${l.price.toFixed(2)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${escapeXml(invoice.id)}</cbc:ID>
  <cbc:UUID>${uuid}</cbc:UUID>
  <cbc:IssueDate>${escapeXml(invoice.issueDate)}</cbc:IssueDate>
  <cbc:IssueTime>${escapeXml(invoice.issueTime)}</cbc:IssueTime>
  <cbc:InvoiceTypeCode name="${plan.invoiceSubtype}">${escapeXml(typeCode)}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>
  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>${Math.max(1, Math.floor(Number(chain.icv) || 1))}</cbc:UUID>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>PIH</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(chain.pih || ZATCA_ROOT_PIH)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="CRN">${escapeXml(seller.crNumber || '')}</cbc:ID></cac:PartyIdentification>
      <cac:PostalAddress>
        <cbc:StreetName>${escapeXml(seller.street || '')}</cbc:StreetName>
        <cbc:CityName>${escapeXml(seller.city || '')}</cbc:CityName>
        <cbc:PostalZone>${escapeXml(seller.postalCode || '')}</cbc:PostalZone>
        <cac:Country><cbc:IdentificationCode>${country}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(seller.vatNumber)}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${escapeXml(seller.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      ${
        invoice.buyerVatNumber
          ? `<cac:PartyTaxScheme><cbc:CompanyID>${escapeXml(invoice.buyerVatNumber)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
          : ''
      }
      <cac:PartyLegalEntity><cbc:RegistrationName>${escapeXml(invoice.buyerName || 'عميل نقدي')}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${currency}">${taxAmount.toFixed(2)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${currency}">${taxExclusive.toFixed(2)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${currency}">${taxAmount.toFixed(2)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>${taxRate > 0 ? 'S' : 'Z'}</cbc:ID>
        <cbc:Percent>${taxRate.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${currency}">${taxExclusive.toFixed(2)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${currency}">${taxExclusive.toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${currency}">${taxInclusive.toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${currency}">${taxInclusive.toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${linesXml}
</Invoice>`;

  return {
    xml,
    uuid,
    hash: computeZatcaInvoiceHash(xml),
    taxExclusive,
    taxAmount,
    taxInclusive,
    workflow: plan,
  };
}

/** @param {NodeJS.ProcessEnv} [env] */
export function getZatcaReadiness(env = process.env) {
  const rawMode = String(env.ZATCA_ENVIRONMENT || 'sandbox')
    .trim()
    .toLowerCase();
  const mode = rawMode === 'production' || rawMode === 'simulation' ? rawMode : 'sandbox';
  const required = ['ZATCA_CSID', 'ZATCA_SECRET', 'ZATCA_PRIVATE_KEY_PEM', 'ZATCA_VAT_NUMBER'];
  const missing = required.filter((k) => !String(env[k] || '').trim());
  const ok = missing.length === 0;
  const anySet = required.some((k) => Boolean(String(env[k] || '').trim()));
  return {
    id: 'zatca',
    label: 'هيئة الزكاة والضريبة والجمارك السعودية (ZATCA المرحلة 2)',
    mode,
    endpointBase: ZATCA_ENDPOINTS[mode],
    status: ok ? 'ready' : anySet ? 'partial' : 'unconfigured',
    ok,
    missing,
    note: ok
      ? `إعدادات ZATCA (${mode}) مكتملة؛ نفّذ فحص الامتثال (Compliance SDK) قبل إصدار الفواتير الحية.`
      : 'أضف شهادة CSID والمفتاح الخاص والرقم الضريبي لتفعيل الربط الحي مع منصة فاتورة.',
  };
}
