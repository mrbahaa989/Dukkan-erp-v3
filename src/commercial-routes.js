// Owner-authenticated HTTP routes for Egypt/GCC commercial readiness:
// - Integration readiness snapshot (9 items, secret-free)
// - Transactional email test trigger (Resend / Postmark)
// - ZATCA Phase 2 (Fatoora) settings, invoice XML/QR preparation, and retry queue processing
import { send, readJson } from './http.js';
import { checkIntegrationsReadiness } from './integrations-readiness.js';
import { getCountryProfile, getCommercialCatalog } from './country-compliance.js';
import { listPaymentGatewaysForCountry } from './payment-gateway.js';
import { getEmailConfig, buildTransactionalEmailHtml, sendTransactionalEmail } from './email-notifier.js';
import {
  ZATCA_ENDPOINTS,
  ZATCA_ROOT_PIH,
  nextZatcaChainState,
  buildZatcaUblXml,
  buildZatcaPhase2QrTlv,
  getZatcaReadiness,
} from './zatca.js';

/** @param {any} data */
export function ensureZatcaState(data) {
  if (!data.zatca || typeof data.zatca !== 'object') {
    data.zatca = {
      icv: 0,
      lastHash: ZATCA_ROOT_PIH,
      settings: {
        sellerName: '',
        vatNumber: '',
        crNumber: '',
        street: '',
        city: '',
        postalCode: '',
        countryCode: 'SA',
        environment: 'sandbox',
      },
      queue: [],
    };
  }
  if (!data.zatca.settings || typeof data.zatca.settings !== 'object') {
    data.zatca.settings = {
      sellerName: '',
      vatNumber: '',
      crNumber: '',
      street: '',
      city: '',
      postalCode: '',
      countryCode: 'SA',
      environment: 'sandbox',
    };
  }
  if (!Array.isArray(data.zatca.queue)) data.zatca.queue = [];
  if (!data.zatca.lastHash) data.zatca.lastHash = ZATCA_ROOT_PIH;
  if (!Number.isFinite(Number(data.zatca.icv))) data.zatca.icv = 0;
  return data.zatca;
}

/** @param {unknown} v @param {number} [max] */
function cleanText(v, max = 160) {
  return String(v ?? '')
    .trim()
    .slice(0, max);
}

/**
 * Create HTTP handler for /api/commercial/* owner routes.
 * @param {{
 *   data: any,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof globalThis.fetch,
 *   save: () => void,
 *   recordAudit?: (data: any, entry: any) => void,
 * }} deps
 */
export function createCommercialHandlers({ data, env = process.env, fetchImpl = globalThis.fetch, save, recordAudit }) {
  ensureZatcaState(data);

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} _url
   * @param {string} p
   * @param {string} method
   * @param {string} who
   */
  return async function handleCommercial(req, res, _url, p, method, who) {
    if (!p.startsWith('/api/commercial/')) return false;
    if (who !== 'owner') {
      send(res, 403, { error: 'Owner access required' });
      return true;
    }

    if (p === '/api/commercial/integrations' && method === 'GET') {
      const countryCode = cleanText(data?.settings?.country || env.DEFAULT_COUNTRY || 'EG', 4).toUpperCase();
      const country = getCountryProfile(countryCode, env);
      const catalog = getCommercialCatalog(country.code, env);
      const gateways = listPaymentGatewaysForCountry(country.code, env);
      const readiness = checkIntegrationsReadiness(env);
      const email = getEmailConfig(env);
      const zatca = getZatcaReadiness(env);
      send(res, 200, {
        country,
        pricing: catalog.pricing,
        gateways,
        readiness,
        email: {
          provider: email.provider,
          configured: email.configured,
          from: email.from,
          missing: email.missing,
        },
        zatca,
      });
      return true;
    }

    if (p === '/api/commercial/email/test' && method === 'POST') {
      const body = await readJson(req);
      const to = cleanText(body.to || data?.settings?.email || '', 180);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        send(res, 400, { error: 'أدخل بريدًا إلكترونيًا صالحًا للاختبار.' });
        return true;
      }
      const cfg = getEmailConfig(env);
      if (!cfg.configured) {
        send(res, 503, {
          ok: false,
          code: 'unconfigured',
          missing: cfg.missing,
          error: 'البريد الرسمي غير مضبوط بعد. أضف EMAIL_FROM ومفتاح RESEND_API_KEY في متغيرات البيئة.',
        });
        return true;
      }
      const html = buildTransactionalEmailHtml({
        title: 'رسالة اختبار من نظام Dukkan ERP',
        brandName: cleanText(data?.settings?.businessName || 'Dukkan ERP', 80),
        bodyLines: [
          'تم توصيل خدمة البريد الإلكتروني الرسمي بنجاح.',
          `المزوّد المستخدم: ${cfg.provider.toUpperCase()}`,
          `الوقت: ${new Date().toISOString()}`,
        ],
        footerNote: 'رسالة اختبار تلقائية للتحقق من إعدادات البريد.',
      });
      const result = await sendTransactionalEmail({
        to,
        subject: 'اختبار البريد الرسمي — Dukkan ERP',
        html,
        text: `تم توصيل خدمة البريد الإلكتروني الرسمي (${cfg.provider}) بنجاح.`,
        env,
        fetchImpl,
      });
      if (!result.ok) {
        send(res, 502, {
          ok: false,
          provider: result.provider,
          status: result.status,
          error: 'فشل إرسال رسالة الاختبار عبر مزوّد البريد.',
        });
        return true;
      }
      recordAudit?.(data, {
        action: 'commercial.email_test',
        entity: 'integration',
        entityId: cfg.provider,
        actor: /** @type {any} */ (req).actor || 'owner',
        after: { to, provider: cfg.provider },
      });
      save();
      send(res, 200, { ok: true, provider: result.provider, to });
      return true;
    }

    if (p === '/api/commercial/zatca/status' && method === 'GET') {
      const z = ensureZatcaState(data);
      const readiness = getZatcaReadiness(env);
      const counts = {
        total: z.queue.length,
        pending: z.queue.filter((x) => x.status === 'pending').length,
        retry: z.queue.filter((x) => x.status === 'retry').length,
        submitted: z.queue.filter((x) => x.status === 'submitted' || x.status === 'cleared' || x.status === 'reported')
          .length,
      };
      send(res, 200, {
        readiness,
        chain: { icv: z.icv, lastHash: z.lastHash },
        settings: z.settings,
        counts,
        recentQueue: z.queue.slice(-20).reverse(),
      });
      return true;
    }

    if (p === '/api/commercial/zatca/settings' && method === 'PUT') {
      const body = await readJson(req);
      const z = ensureZatcaState(data);
      const vatNumber = cleanText(body.vatNumber ?? z.settings.vatNumber, 20).replace(/\s+/g, '');
      if (vatNumber && !/^3\d{13}3$/.test(vatNumber)) {
        send(res, 400, { error: 'الرقم الضريبي السعودي يجب أن يتكون من 15 رقمًا يبدأ وينتهي بـ 3.' });
        return true;
      }
      const rawEnv = cleanText(body.environment ?? z.settings.environment ?? 'sandbox', 20).toLowerCase();
      const environment = rawEnv === 'production' || rawEnv === 'simulation' ? rawEnv : 'sandbox';
      z.settings = {
        sellerName: cleanText(body.sellerName ?? z.settings.sellerName ?? data?.settings?.businessName, 160),
        vatNumber,
        crNumber: cleanText(body.crNumber ?? z.settings.crNumber, 30),
        street: cleanText(body.street ?? z.settings.street, 180),
        city: cleanText(body.city ?? z.settings.city, 80),
        postalCode: cleanText(body.postalCode ?? z.settings.postalCode, 12),
        countryCode: cleanText(body.countryCode ?? z.settings.countryCode ?? 'SA', 2).toUpperCase() || 'SA',
        environment,
      };
      recordAudit?.(data, {
        action: 'zatca.settings_update',
        entity: 'integration',
        entityId: 'zatca',
        actor: /** @type {any} */ (req).actor || 'owner',
        after: { vatNumber: z.settings.vatNumber, environment: z.settings.environment },
      });
      save();
      send(res, 200, { ok: true, settings: z.settings, readiness: getZatcaReadiness(env) });
      return true;
    }

    const prepMatch = p.match(/^\/api\/commercial\/zatca\/invoices\/([^/]+)\/prepare$/);
    if (prepMatch && method === 'POST') {
      const saleId = decodeURIComponent(prepMatch[1]);
      const sale = (Array.isArray(data.sales) ? data.sales : []).find((s) => String(s.id) === saleId);
      if (!sale) {
        send(res, 404, { error: 'الفاتورة غير موجودة.' });
        return true;
      }
      const z = ensureZatcaState(data);
      const existing = z.queue.find((q) => String(q.saleId) === saleId);
      if (existing) {
        send(res, 200, { ok: true, idempotent: true, item: existing });
        return true;
      }
      const sellerName = cleanText(z.settings.sellerName || data?.settings?.businessName || 'Dukkan Store', 160);
      const sellerVat = cleanText(z.settings.vatNumber || env.ZATCA_VAT_NUMBER || data?.settings?.taxId || '', 20);
      if (!sellerVat) {
        send(res, 400, { error: 'أضف الرقم الضريبي للمنشأة في إعدادات ZATCA أولًا.' });
        return true;
      }
      const chain = nextZatcaChainState(z);
      const issuedAt = new Date(sale.at || Date.now());
      const iso = Number.isNaN(issuedAt.getTime()) ? new Date().toISOString() : issuedAt.toISOString();
      const body = await readJson(req).catch(() => ({}));
      const taxRate = Number.isFinite(Number(sale.taxRate ?? data?.settings?.taxRate))
        ? Number(sale.taxRate ?? data?.settings?.taxRate)
        : 15;
      const items = (Array.isArray(sale.items) ? sale.items : []).map((it) => ({
        name: cleanText(it.name || 'Item', 120),
        qty: Number(it.qty || 1),
        unitPrice: Number(it.price ?? it.unitPrice ?? 0),
      }));
      const built = buildZatcaUblXml(
        {
          id: String(sale.no || sale.id),
          issueDate: iso.slice(0, 10),
          issueTime: iso.slice(11, 19),
          currency: 'SAR',
          typeCode: sale.refunded ? '381' : '388',
          buyerName: cleanText(body.buyerName || sale.customerName || 'عميل نقدي', 120),
          buyerVatNumber: cleanText(body.buyerVatNumber || '', 20),
          taxRate,
          items,
        },
        {
          name: sellerName,
          vatNumber: sellerVat,
          crNumber: z.settings.crNumber,
          street: z.settings.street,
          city: z.settings.city,
          postalCode: z.settings.postalCode,
          countryCode: z.settings.countryCode || 'SA',
        },
        chain
      );
      const qrTlv = buildZatcaPhase2QrTlv({
        sellerName,
        vatNumber: sellerVat,
        timestampIso: iso,
        totalWithVat: built.taxInclusive,
        vatTotal: built.taxAmount,
        invoiceHash: built.hash,
      });
      z.icv = chain.icv;
      z.lastHash = built.hash;
      const item = {
        saleId: String(sale.id),
        invoiceNo: String(sale.no || sale.id),
        uuid: built.uuid,
        icv: chain.icv,
        pih: chain.pih,
        hash: built.hash,
        workflow: built.workflow,
        taxExclusive: built.taxExclusive,
        taxAmount: built.taxAmount,
        taxInclusive: built.taxInclusive,
        qrTlv,
        xml: built.xml,
        status: 'pending',
        attempts: 0,
        lastError: '',
        createdAt: new Date().toISOString(),
      };
      z.queue.push(item);
      if (z.queue.length > 5000) z.queue.splice(0, z.queue.length - 5000);
      save();
      send(res, 201, { ok: true, idempotent: false, item });
      return true;
    }

    if (p === '/api/commercial/zatca/queue/retry' && method === 'POST') {
      const z = ensureZatcaState(data);
      const readiness = getZatcaReadiness(env);
      const pending = z.queue.filter((x) => x.status === 'pending' || x.status === 'retry');
      if (!readiness.ok) {
        send(res, 503, {
          ok: false,
          code: 'unconfigured',
          pendingCount: pending.length,
          missing: readiness.missing,
          error: 'إعدادات ZATCA غير مكتملة بعد. أضف ZATCA_CSID وZATCA_SECRET وZATCA_PRIVATE_KEY_PEM وZATCA_VAT_NUMBER.',
        });
        return true;
      }
      const base = ZATCA_ENDPOINTS[readiness.mode];
      const authHeader =
        'Basic ' +
        Buffer.from(`${String(env.ZATCA_CSID || '').trim()}:${String(env.ZATCA_SECRET || '').trim()}`).toString(
          'base64'
        );
      let succeeded = 0;
      let failed = 0;
      for (const item of pending.slice(0, 25)) {
        item.attempts = Number(item.attempts || 0) + 1;
        item.lastAttemptAt = new Date().toISOString();
        try {
          const url = base + (item.workflow?.endpointPath || '/invoices/reporting/single');
          const resp = await fetchImpl(url, {
            method: 'POST',
            headers: {
              authorization: authHeader,
              'content-type': 'application/json',
              'accept-version': 'V2',
              'accept-language': 'ar',
            },
            body: JSON.stringify({
              invoiceHash: item.hash,
              uuid: item.uuid,
              invoice: Buffer.from(String(item.xml || ''), 'utf8').toString('base64'),
            }),
          });
          if (resp.ok) {
            item.status = item.workflow?.workflow === 'clearance' ? 'cleared' : 'reported';
            item.lastError = '';
            succeeded++;
          } else {
            item.status = 'retry';
            item.lastError = `HTTP ${resp.status}`;
            failed++;
          }
        } catch (err) {
          item.status = 'retry';
          item.lastError = cleanText(/** @type {any} */ (err)?.message || 'network_error', 160);
          failed++;
        }
      }
      save();
      send(res, 200, { ok: true, mode: readiness.mode, processed: succeeded + failed, succeeded, failed });
      return true;
    }

    send(res, 404, { error: 'Commercial route not found' });
    return true;
  };
}
