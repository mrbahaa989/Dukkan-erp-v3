// Egypt Tax Authority (ETA) HTTP routes, encrypted per-store config, automatic background queue
// with exponential backoff retry, per-device previousUUID chains, status polling, and reconciliation.
import crypto from 'node:crypto';
import {
  getEtaEnvConfig,
  resolveEtaRuntime,
  validateEtaSettings,
  computeEtaUuid,
  canonicalizeEtaDocument,
  signEtaDocument,
  requestEtaToken,
  submitEtaBatch,
  pollEtaSubmission,
  testEtaConnection,
  probeEtaSignerBridge,
  buildEtaQrUrl,
  clearEtaTokenCache,
} from './eta-client.js';
import {
  buildEtaInvoice,
  buildEtaCreditNote,
  buildEtaDebitNote,
  buildEtaReceipt,
  validateEtaSale,
  ERECEIPT_NATIONAL_ID_THRESHOLD,
  EINVOICE_NATIONAL_ID_THRESHOLD,
} from './eta-builders.js';
import { encryptSecret } from './secrets-vault.js';
import { ensureEtaState, createEtaQueue } from './eta-docs.js';

export {
  ensureEtaState,
  getEtaEnvConfig,
  resolveEtaRuntime,
  validateEtaSettings,
  computeEtaUuid,
  canonicalizeEtaDocument,
  signEtaDocument,
  requestEtaToken,
  submitEtaBatch,
  pollEtaSubmission,
  testEtaConnection,
  buildEtaQrUrl,
  buildEtaInvoice,
  buildEtaCreditNote,
  buildEtaDebitNote,
  buildEtaReceipt,
  validateEtaSale,
  ERECEIPT_NATIONAL_ID_THRESHOLD,
  EINVOICE_NATIONAL_ID_THRESHOLD,
};

function csvCell(v) {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function createEtaHandlers({
  data,
  send,
  readJson,
  save,
  dayOf,
  recordAudit,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  ensureEtaState(data);

  const {
    productsMap,
    partyOf,
    getQueueMap,
    deviceKey,
    getPrevUuid,
    enqueueSale,
    enqueueRefund,
    processQueue,
    buildReconciliation,
    startWorker,
    stopWorker,
  } = createEtaQueue({ data, save, dayOf, env, fetchImpl });

  async function handleEta(req, res, url, p, method, who) {
    if (!p.startsWith('/api/eta/')) return false;
    if (who !== 'owner') return send(res, 403, { error: 'إدارة الفاتورة الإلكترونية متاحة للمالك فقط' });
    ensureEtaState(data);
    const s = data.settings || {};

    if (p === '/api/eta/config' && method === 'GET') {
      return send(res, 200, { config: getEtaEnvConfig(env, data), readiness: validateEtaSettings(s) });
    }
    if (p === '/api/eta/config' && method === 'PUT') {
      const b = await readJson(req);
      const vc = data.etaConfig;
      if (b.environment === 'production' || b.environment === 'sandbox') vc.environment = b.environment;
      if (typeof b.autoSubmit === 'boolean') vc.autoSubmit = b.autoSubmit;
      if (b.defaultFormat === 'ereceipt' || b.defaultFormat === 'einvoice') vc.defaultFormat = b.defaultFormat;
      if (['auto', 'external-signer-http', 'cloud-hsm', 'manual-review'].includes(b.signerMode))
        vc.signerMode = b.signerMode;
      if (typeof b.posSerial === 'string') vc.posSerial = b.posSerial.trim().slice(0, 80);
      if (typeof b.posOsVersion === 'string') vc.posOsVersion = b.posOsVersion.trim().slice(0, 40);
      if (typeof b.posModelFramework === 'string') vc.posModelFramework = b.posModelFramework.trim().slice(0, 20);
      if (typeof b.signerUrl === 'string') vc.signerUrl = b.signerUrl.trim().slice(0, 300);
      if (typeof b.cloudHsmUrl === 'string') vc.cloudHsmUrl = b.cloudHsmUrl.trim().slice(0, 300);
      // Encrypt sensitive credentials at rest; blank preserves existing value, clear* removes it
      const secretMap = [
        ['clientId', 'clientIdEnc', 'clearClientId'],
        ['clientSecret', 'clientSecretEnc', 'clearClientSecret'],
        ['posPresharedKey', 'posPresharedKeyEnc', 'clearPosPresharedKey'],
        ['signerToken', 'signerTokenEnc', 'clearSignerToken'],
        ['cloudHsmToken', 'cloudHsmTokenEnc', 'clearCloudHsmToken'],
      ];
      for (const [plainKey, encKey, clearKey] of secretMap) {
        if (b[clearKey] === true) vc[encKey] = '';
        else if (typeof b[plainKey] === 'string' && b[plainKey].trim()) {
          vc[encKey] = encryptSecret(b[plainKey].trim(), data, env);
        }
      }
      clearEtaTokenCache();
      recordAudit(data, {
        action: 'eta.config.update',
        entity: 'eta',
        entityId: vc.environment,
        actor: req.actor || 'owner',
        after: {
          environment: vc.environment,
          autoSubmit: vc.autoSubmit,
          defaultFormat: vc.defaultFormat,
          signerMode: vc.signerMode,
        },
      });
      save();
      return send(res, 200, { ok: true, config: getEtaEnvConfig(env, data) });
    }
    if (p === '/api/eta/test-connection' && method === 'POST') {
      const tested = await testEtaConnection({ env, data, fetchImpl });
      return send(res, 200, tested);
    }
    if (p === '/api/eta/test-signer' && method === 'POST') {
      const probed = await probeEtaSignerBridge({ env, data, fetchImpl });
      return send(res, 200, probed);
    }

    if (p === '/api/eta/status' && method === 'GET') {
      const readiness = validateEtaSettings(s);
      const envCfg = getEtaEnvConfig(env, data);
      const counts = {
        totalSales: (data.sales || []).filter((x) => !x.refunded).length,
        draft: 0,
        validated: 0,
        queued: 0,
        submitted: 0,
        valid: 0,
        invalid: 0,
        error: 0,
      };
      for (const q of data.etaQueue) {
        if (q.status in counts) counts[q.status] += 1;
      }
      const missingProductCodes = (data.products || []).filter(
        (x) => x.active !== false && !x.etaCode && !/^\d{8,14}$/.test(String(x.barcode || ''))
      ).length;
      return send(res, 200, {
        readiness,
        env: envCfg,
        counts,
        missingProductCodes,
        lastUuid: data.etaMeta.lastUuid || '',
        deviceChains: data.etaMeta.deviceChains || {},
        lastSubmissionAt: data.etaMeta.lastSubmissionAt || null,
      });
    }

    if (p === '/api/eta/documents' && method === 'GET') {
      const qMap = getQueueMap();
      const map = productsMap();
      const format = url.searchParams.get('format') === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40));
      const docs = [...(data.sales || [])]
        .sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0))
        .slice(0, limit)
        .map((sale) => {
          const queued = qMap.get(sale.id);
          const check = validateEtaSale(sale, s, map, format, { party: partyOf(sale), allowRefundAsReturn: false });
          return {
            saleId: sale.id,
            no: sale.no,
            at: sale.at,
            customer: sale.customer || 'عميل نقدي',
            total: sale.total,
            tax: sale.tax || 0,
            method: sale.method,
            refunded: Boolean(sale.refunded),
            receiverType: check.receiverType || 'P',
            status: queued?.status || (check.valid ? 'draft' : 'invalid'),
            uuid: queued?.uuid || '',
            submissionId: queued?.submissionId || '',
            qrUrl: queued?.qrUrl || '',
            attempts: queued?.attempts || 0,
            lastError: queued?.lastError || '',
            valid: check.valid,
            errorsCount: check.issues.filter((i) => i.level === 'error').length,
            warningsCount: check.issues.filter((i) => i.level === 'warning').length,
          };
        });
      return send(res, 200, { format, documents: docs });
    }

    if (p === '/api/eta/validate' && method === 'POST') {
      const b = await readJson(req);
      const format = b.format === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const sale = (data.sales || []).find((x) => x.id === b.saleId || x.no === Number(b.no));
      if (!sale) return send(res, 404, { error: 'الفاتورة غير موجودة' });
      const map = productsMap();
      const party = partyOf(sale);
      const check = validateEtaSale(sale, s, map, format, { party });
      const dev = deviceKey(sale);
      const payload =
        format === 'ereceipt'
          ? buildEtaReceipt(sale, s, map, getPrevUuid(dev), { party, deviceSerial: dev })
          : buildEtaInvoice(sale, s, map, { party });
      return send(res, 200, { ...check, saleNo: sale.no, preview: payload });
    }

    if (p === '/api/eta/queue' && method === 'POST') {
      const b = await readJson(req);
      const format = b.format === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const ids = Array.isArray(b.saleIds) ? b.saleIds.map(String) : [];
      let queued = 0;
      const rejected = [];
      for (const id of ids) {
        const sale = (data.sales || []).find((x) => x.id === id);
        if (!sale) continue;
        const out = enqueueSale(sale, /** @type {any} */ ({ format }));
        if (out?.ok) queued += 1;
        else if (out)
          rejected.push({
            saleNo: sale.no,
            errors: (out.issues || []).filter((i) => i.level === 'error').map((i) => i.message),
          });
      }
      if (queued > 0) {
        recordAudit(data, {
          action: 'eta.queue',
          entity: 'eta',
          entityId: format,
          actor: req.actor || 'owner',
          after: { queued, format },
        });
        save();
      }
      return send(res, 200, { ok: true, queued, rejected, lastUuid: data.etaMeta.lastUuid });
    }

    let rsm;
    if ((rsm = p.match(/^\/api\/eta\/resubmit\/([\w-]+)$/)) && method === 'POST') {
      const sale = (data.sales || []).find((x) => x.id === rsm[1]);
      if (!sale) return send(res, 404, { error: 'الفاتورة غير موجودة' });
      const prev = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
      const fmt = prev?.format || resolveEtaRuntime(data, env).defaultFormat || 'einvoice';
      const out = enqueueSale(sale, { format: fmt, referenceOldUUID: prev?.uuid || '' });
      if (!out?.ok)
        return send(res, 400, {
          ok: false,
          error: out?.item?.lastError || 'البيانات غير مكتملة بعد',
          issues: out?.issues || [],
        });
      recordAudit(data, {
        action: 'eta.resubmit',
        entity: 'eta',
        entityId: sale.id,
        actor: req.actor || 'owner',
        after: { uuid: out.uuid, referenceOldUUID: prev?.uuid || '' },
      });
      save();
      return send(res, 200, { ok: true, item: out.item });
    }

    if (p === '/api/eta/submit-sandbox' && method === 'POST') {
      const b = await readJson(req);
      const format = b.format === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const pending = data.etaQueue
        .filter((q) => (q.status === 'queued' || (b.retryErrors && q.status === 'error')) && q.format === format)
        .slice(0, 20);
      if (!pending.length) {
        return send(res, 400, { error: 'لا توجد مستندات مجهزة في قائمة الإرسال لهذا النوع.' });
      }
      const envCfg = getEtaEnvConfig(env, data);
      const out = await processQueue(/** @type {any} */ ({ format, limit: 20, force: Boolean(b.retryErrors) }));
      const first = out.results[0] || {};
      if (!first.ok) {
        return send(res, 502, {
          ok: false,
          error: first.error || 'فشل الإرسال',
          environment: envCfg.environment,
          signer: envCfg.signer,
        });
      }
      recordAudit(data, {
        action: 'eta.submit',
        entity: 'eta',
        entityId: first.submissionId || format,
        actor: req.actor || 'owner',
        after: { count: first.submitted, format, env: envCfg.environment },
      });
      return send(res, 200, {
        ok: true,
        submitted: first.submitted,
        rejected: first.rejected || 0,
        submissionId: first.submissionId || '',
        environment: envCfg.environment,
      });
    }

    if (p === '/api/eta/process-queue' && method === 'POST') {
      const b = await readJson(req);
      const out = await processQueue({
        format: b.format || null,
        limit: Math.min(50, Number(b.limit) || 20),
        force: Boolean(b.force),
      });
      return send(res, 200, { ok: true, ...out });
    }

    if (p === '/api/eta/reconciliation' && method === 'GET') {
      const okDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
      const rec = buildReconciliation(okDate(url.searchParams.get('from')), okDate(url.searchParams.get('to')));
      if (url.searchParams.get('export') === 'csv') {
        const header = [
          'رقم الفاتورة',
          'التاريخ',
          'العميل',
          'الإجمالي',
          'الضريبة',
          'مرتجع',
          'حالة الضرائب',
          'UUID',
          'رقم الإرسال',
          'ملاحظات الخطأ',
        ];
        const lines = [header.map(csvCell).join(',')];
        for (const r of /** @type {any[]} */ (rec.rows)) {
          lines.push(
            [
              r.no,
              r.at,
              r.customer,
              r.total,
              r.tax,
              r.refunded ? 'نعم' : 'لا',
              r.etaStatus,
              r.uuid,
              r.submissionId,
              r.lastError,
            ]
              .map(csvCell)
              .join(',')
          );
        }
        return send(res, 200, '\ufeff' + lines.join('\r\n'), {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="eta-reconciliation.csv"',
        });
      }
      return send(res, 200, rec);
    }

    if (p === '/api/eta/export' && method === 'GET') {
      const okDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
      const from = okDate(url.searchParams.get('from'));
      const to = okDate(url.searchParams.get('to'));
      const format = url.searchParams.get('format') === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const map = productsMap();
      const docs = [];
      const skipped = [];
      let prevUuid = '';
      for (const sale of data.sales || []) {
        const d = dayOf(sale.at);
        if ((from && d < from) || (to && d > to)) continue;
        if (sale.refunded) {
          skipped.push({ no: sale.no, reason: 'مرتجع' });
          continue;
        }
        const party = partyOf(sale);
        if (format === 'ereceipt') {
          const rec = buildEtaReceipt(sale, s, map, prevUuid, { party });
          prevUuid = rec.header.uuid;
          docs.push(rec);
        } else {
          docs.push(buildEtaInvoice(sale, s, map, { party }));
        }
      }
      const readiness = validateEtaSettings(s);
      const envCfg = getEtaEnvConfig(env, data);
      const filename = format === 'ereceipt' ? 'eta-receipts-v1.2.json' : 'eta-invoices.json';
      const payload = {
        format,
        version: format === 'ereceipt' ? '1.2' : '1.0',
        environment: envCfg.environment,
        signer: envCfg.signer.label,
        note: 'مستندات متوافقة مع بنية مصلحة الضرائب المصرية بحسابات دقيقة بالقرش.',
        missingSettings: readiness.missing,
        count: docs.length,
        skipped,
        documents: docs,
      };
      return send(res, 200, JSON.stringify(payload, null, 2), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
      });
    }

    if (p === '/api/eta/readiness-report' && method === 'GET') {
      const readiness = validateEtaSettings(s);
      const envCfg = getEtaEnvConfig(env, data);
      const blockers = [];
      if (!readiness.ready) blockers.push(`بيانات ضريبية ناقصة في الإعدادات (${readiness.missing.join(', ')})`);
      if (!envCfg.credentialsConfigured && !envCfg.posAuthConfigured)
        blockers.push('مفاتيح الربط الرسمية غير مضبوطة (Client ID/Secret أو POS Pre-shared Key)');
      if (!envCfg.signer.configured && envCfg.signerPref !== 'manual-review')
        blockers.push('التوقيع الإلكتروني الفعلي غير متصل (وكيل USB Token أو خادم HSM سحابي)');
      if (envCfg.environment !== 'production')
        blockers.push('الخادم يعمل حاليًا على بيئة الاختبار (preprod) وليس الإنتاج');
      return send(res, 200, {
        environment: envCfg.environment,
        productionReady: blockers.length === 0,
        codeCapabilities: {
          einvoiceV10: true,
          ereceiptV12Chain: true,
          creditNoteC: true,
          debitNoteD: true,
          returnReceiptR: true,
          b2bReceiverAddress: true,
          nationalIdThresholds: true,
          canonicalSerializer: true,
          encryptedVaultConfig: true,
          autoSubmitQueue: true,
          signerBridgeUsbAndCloudHsm: true,
          productionUnsignedGate: true,
          submissionPolling: true,
          reconciliationReport: true,
        },
        externalBlockers: blockers,
        env: envCfg,
        readiness,
      });
    }

    const subMatch = p.match(/^\/api\/eta\/submission\/([a-zA-Z0-9_-]{6,120})$/);
    if (subMatch && method === 'GET') {
      const fmt = url.searchParams.get('format') === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const polled = await pollEtaSubmission({ submissionId: subMatch[1], format: fmt, env, data, fetchImpl });
      if (polled.ok) {
        for (const q of data.etaQueue) {
          if (q.submissionId === subMatch[1]) {
            const ov = String(polled.overallStatus || '').toLowerCase();
            if (ov === 'valid' || ov === 'accepted') q.status = 'valid';
            else if (ov === 'invalid' || ov === 'rejected') q.status = 'invalid';
            q.updatedAt = new Date().toISOString();
          }
        }
        save();
      }
      return send(res, polled.status || (polled.ok ? 200 : 502), polled);
    }

    return send(res, 404, { error: 'مسار الفاتورة الإلكترونية غير موجود' });
  }

  handleEta.enqueueSale = enqueueSale;
  handleEta.enqueueRefund = enqueueRefund;
  handleEta.processQueue = processQueue;
  handleEta.startWorker = startWorker;
  handleEta.stopWorker = stopWorker;
  handleEta.buildReconciliation = buildReconciliation;
  return handleEta;
}
