// Egypt Tax Authority (ETA) document queue, retry worker, previousUUID chains & reconciliation.
import crypto from 'node:crypto';
import { resolveEtaRuntime, computeEtaUuid, submitEtaBatch, buildEtaQrUrl } from './eta-client.js';
import { buildEtaInvoice, buildEtaCreditNote, buildEtaReceipt, validateEtaSale } from './eta-builders.js';
import { round2 } from './money.js';
import { sendMonitoringAlert } from './backups-helper.js';

const RETRY_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
const MAX_RETRY_ATTEMPTS = 5;

export function ensureEtaState(data) {
  if (!Array.isArray(data.etaQueue)) data.etaQueue = [];
  if (!data.etaMeta || typeof data.etaMeta !== 'object') {
    data.etaMeta = { lastUuid: '', deviceChains: {}, lastSubmissionAt: null, mode: 'sandbox' };
  }
  if (!data.etaMeta.deviceChains || typeof data.etaMeta.deviceChains !== 'object') {
    data.etaMeta.deviceChains = {};
  }
  if (!data.etaConfig || typeof data.etaConfig !== 'object') {
    data.etaConfig = { environment: 'sandbox', autoSubmit: false, defaultFormat: 'einvoice', signerMode: 'auto' };
  }
}

export function createEtaQueue({ data, save, dayOf, env = process.env, fetchImpl = globalThis.fetch }) {
  ensureEtaState(data);

  const productsMap = () => new Map((data.products || []).map((p) => [p.id, p]));
  const partyOf = (sale) => (sale?.partyId ? (data.parties || []).find((p) => p.id === sale.partyId) || null : null);
  const getQueueMap = () => {
    ensureEtaState(data);
    const m = new Map();
    for (const q of data.etaQueue) {
      if (!m.has(q.saleId) || q.docKind === 'sale') m.set(q.saleId, q);
    }
    return m;
  };
  const deviceKey = (sale) => {
    const rt = resolveEtaRuntime(data, env);
    return String(sale?.deviceSerial || rt.posSerial || data.settings?.etaDeviceSerial || 'DUKKAN-POS-01').trim();
  };
  const getPrevUuid = (dev) => String(data.etaMeta.deviceChains[dev] || data.etaMeta.lastUuid || '');
  const setPrevUuid = (dev, uuid) => {
    data.etaMeta.deviceChains[dev] = uuid;
    data.etaMeta.lastUuid = uuid;
  };

  /** Enqueue a newly completed sale into the ETA queue (safe non-blocking hook). */
  function enqueueSale(sale, { format = null, auto = false, referenceOldUUID = '' } = {}) {
    ensureEtaState(data);
    const rt = resolveEtaRuntime(data, env);
    if (auto && !rt.autoSubmit) return null;
    const fmt = format || rt.defaultFormat || 'einvoice';
    const s = data.settings || {};
    const map = productsMap();
    const party = partyOf(sale);
    const check = validateEtaSale(sale, s, map, fmt, { party });
    if (!check.valid) {
      const item = {
        id: crypto.randomUUID(),
        saleId: sale.id,
        saleNo: sale.no,
        docKind: 'sale',
        format: fmt,
        status: 'invalid',
        uuid: '',
        previousUUID: '',
        referenceOldUUID: referenceOldUUID || '',
        deviceSerial: deviceKey(sale),
        submissionId: '',
        qrUrl: '',
        attempts: 0,
        nextRetryAt: null,
        lastError: check.issues
          .filter((i) => i.level === 'error')
          .map((i) => i.message)
          .join(' · '),
        payload: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const existing = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
      if (existing) Object.assign(existing, item, { id: existing.id, createdAt: existing.createdAt });
      else data.etaQueue.unshift(item);
      return { ok: false, item, issues: check.issues };
    }

    const dev = deviceKey(sale);
    const prevUuid = fmt === 'ereceipt' ? getPrevUuid(dev) : '';
    /** @type {any} */
    const docPayload =
      fmt === 'ereceipt'
        ? buildEtaReceipt(sale, s, map, prevUuid, { party, deviceSerial: dev, referenceOldUUID })
        : buildEtaInvoice(sale, s, map, { party });
    const uuid = docPayload.header?.uuid || computeEtaUuid(docPayload);
    const qrUrl = buildEtaQrUrl({
      uuid,
      dateTimeIssued: docPayload.header?.dateTimeIssued || docPayload.dateTimeIssued,
      environment: rt.environment,
      format: fmt,
    });
    const nowIso = new Date().toISOString();
    const existing = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
    const rec = {
      id: existing?.id || crypto.randomUUID(),
      saleId: sale.id,
      saleNo: sale.no,
      docKind: 'sale',
      format: fmt,
      status: 'queued',
      uuid,
      previousUUID: prevUuid,
      referenceOldUUID: referenceOldUUID || '',
      deviceSerial: dev,
      submissionId: '',
      qrUrl,
      attempts: 0,
      nextRetryAt: nowIso,
      lastError: '',
      payload: docPayload,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    if (existing) Object.assign(existing, rec);
    else data.etaQueue.unshift(rec);
    if (fmt === 'ereceipt') setPrevUuid(dev, uuid);
    if (data.etaQueue.length > 2000) data.etaQueue.length = 2000;
    return { ok: true, item: rec, uuid, qrUrl };
  }

  /** Enqueue a Credit Note ('C') or Return Receipt ('R') for a refunded sale. */
  function enqueueRefund(sale, { format = null } = {}) {
    ensureEtaState(data);
    const rt = resolveEtaRuntime(data, env);
    const orig = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
    const fmt = format || orig?.format || rt.defaultFormat || 'einvoice';
    const s = data.settings || {};
    const map = productsMap();
    const party = partyOf(sale);
    const dev = deviceKey(sale);
    const refUuid = orig?.uuid || '';
    const prevUuid = fmt === 'ereceipt' ? getPrevUuid(dev) : '';
    /** @type {any} */
    const payload =
      fmt === 'ereceipt'
        ? buildEtaReceipt(sale, s, map, prevUuid, {
            party,
            deviceSerial: dev,
            receiptType: 'R',
            referenceUUID: refUuid,
          })
        : buildEtaCreditNote(sale, s, map, refUuid, { party });
    const uuid = payload.header?.uuid || computeEtaUuid(payload);
    const nowIso = new Date().toISOString();
    const rec = {
      id: crypto.randomUUID(),
      saleId: sale.id,
      saleNo: sale.no,
      docKind: 'refund',
      format: fmt,
      status: 'queued',
      uuid,
      previousUUID: prevUuid,
      referenceUUID: refUuid,
      deviceSerial: dev,
      submissionId: '',
      qrUrl: buildEtaQrUrl({
        uuid,
        dateTimeIssued: payload.header?.dateTimeIssued || payload.dateTimeIssued,
        environment: rt.environment,
        format: fmt,
      }),
      attempts: 0,
      nextRetryAt: nowIso,
      lastError: '',
      payload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    data.etaQueue.unshift(rec);
    if (fmt === 'ereceipt') setPrevUuid(dev, uuid);
    if (data.etaQueue.length > 2000) data.etaQueue.length = 2000;
    return { ok: true, item: rec, uuid };
  }

  /** Process due queued documents (strict FIFO for e-Receipt chains, exponential backoff retry). */
  async function processQueue({ format = null, limit = 20, force = false } = {}) {
    ensureEtaState(data);
    const rt = resolveEtaRuntime(data, env);
    const nowMs = Date.now();
    const formats = format ? [format] : ['einvoice', 'ereceipt'];
    let submitted = 0;
    let failed = 0;
    const results = [];

    for (const fmt of formats) {
      const due = data.etaQueue
        .filter(
          (q) =>
            q.format === fmt &&
            q.payload &&
            (q.status === 'queued' || (force && q.status === 'error')) &&
            (force || !q.nextRetryAt || Date.parse(q.nextRetryAt) <= nowMs)
        )
        .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0))
        .slice(0, limit);
      if (!due.length) continue;

      const res = await submitEtaBatch({ documents: due.map((q) => q.payload), format: fmt, env, data, fetchImpl });
      const nowIso = new Date().toISOString();
      if (!res.ok) {
        failed += due.length;
        for (const q of due) {
          q.attempts = Number(q.attempts || 0) + 1;
          q.lastError = res.error || 'فشل الإرسال';
          q.updatedAt = nowIso;
          if (res.retryable && q.attempts < MAX_RETRY_ATTEMPTS) {
            q.status = 'queued';
            q.nextRetryAt = new Date(
              nowMs + RETRY_BACKOFF_MS[Math.min(q.attempts - 1, RETRY_BACKOFF_MS.length - 1)]
            ).toISOString();
          } else {
            q.status = 'error';
            q.nextRetryAt = null;
          }
        }
        results.push({ format: fmt, ok: false, error: res.error, count: due.length });
        continue;
      }

      data.etaMeta.lastSubmissionAt = nowIso;
      const rejMap = new Map((res.rejected || []).map((r) => [String(r.internalId || r.uuid || ''), r]));
      const accSet = new Set((res.accepted || []).map((a) => String(a.internalId || a.uuid || '')));
      for (const q of due) {
        const key1 = String(q.payload?.internalID || q.payload?.header?.receiptNumber || '');
        const key2 = String(q.uuid || '');
        const rej = rejMap.get(key1) || rejMap.get(key2);
        if (rej) {
          q.status = 'invalid';
          q.lastError =
            rej.error?.message ||
            (Array.isArray(rej.error?.details)
              ? rej.error.details.map((d) => d.message).join(' · ')
              : 'مرفوض من بوابة الضرائب');
        } else {
          q.status = accSet.has(key1) || accSet.has(key2) ? 'submitted' : 'submitted';
          q.submissionId = res.submissionId || '';
          q.lastError = '';
          q.nextRetryAt = null;
          submitted += 1;
        }
        q.updatedAt = nowIso;
      }
      results.push({
        format: fmt,
        ok: true,
        submissionId: res.submissionId,
        submitted: due.length - rejMap.size,
        rejected: rejMap.size,
      });
    }

    if (submitted || failed || results.length) save();
    const alertUrl = String(env.MONITOR_ALERT_WEBHOOK_URL || '').trim();
    if (failed > 0 && alertUrl) {
      const terminalCount = data.etaQueue.filter((q) => q.status === 'error').length;
      if (terminalCount > 0) {
        sendMonitoringAlert({
          url: alertUrl,
          event: 'eta.queue_failed',
          payload: { failedBatch: failed, terminalErrors: terminalCount, environment: rt.environment },
          fetchImpl,
        }).catch(() => {});
      }
    }
    return { submitted, failed, environment: rt.environment, results };
  }

  /** Build reconciliation summary comparing Dukkan ledger sales/tax vs ETA statuses. */
  function buildReconciliation(from = '', to = '') {
    ensureEtaState(data);
    const sales = (data.sales || []).filter((sale) => {
      const d = dayOf(sale.at);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    const qMap = getQueueMap();
    const sum = {
      from: from || null,
      to: to || null,
      dukkanSalesCount: 0,
      dukkanSalesTotal: 0,
      dukkanTaxTotal: 0,
      dukkanRefundsTotal: 0,
      etaAcceptedCount: 0,
      etaAcceptedTotal: 0,
      etaSubmittedCount: 0,
      etaSubmittedTotal: 0,
      etaPendingCount: 0,
      etaPendingTotal: 0,
      etaRejectedCount: 0,
      etaRejectedTotal: 0,
      unsubmittedCount: 0,
      unsubmittedTotal: 0,
      differenceTotal: 0,
      rows: [],
    };
    for (const sale of sales) {
      const tot = round2(sale.total || 0);
      const tax = round2(sale.tax || 0);
      if (sale.refunded) sum.dukkanRefundsTotal = round2(sum.dukkanRefundsTotal + tot);
      else {
        sum.dukkanSalesCount += 1;
        sum.dukkanSalesTotal = round2(sum.dukkanSalesTotal + tot);
        sum.dukkanTaxTotal = round2(sum.dukkanTaxTotal + tax);
      }
      const q = qMap.get(sale.id);
      const st = q?.status || 'unsubmitted';
      if (!sale.refunded) {
        if (st === 'valid') {
          sum.etaAcceptedCount += 1;
          sum.etaAcceptedTotal = round2(sum.etaAcceptedTotal + tot);
        } else if (st === 'submitted') {
          sum.etaSubmittedCount += 1;
          sum.etaSubmittedTotal = round2(sum.etaSubmittedTotal + tot);
        } else if (st === 'queued') {
          sum.etaPendingCount += 1;
          sum.etaPendingTotal = round2(sum.etaPendingTotal + tot);
        } else if (st === 'invalid' || st === 'error') {
          sum.etaRejectedCount += 1;
          sum.etaRejectedTotal = round2(sum.etaRejectedTotal + tot);
        } else {
          sum.unsubmittedCount += 1;
          sum.unsubmittedTotal = round2(sum.unsubmittedTotal + tot);
        }
      }
      /** @type {any[]} */ (sum.rows).push({
        saleId: sale.id,
        no: sale.no,
        at: sale.at,
        customer: sale.customer || 'عميل نقدي',
        total: tot,
        tax,
        refunded: Boolean(sale.refunded),
        etaStatus: st,
        uuid: q?.uuid || '',
        submissionId: q?.submissionId || '',
        lastError: q?.lastError || '',
        qrUrl: q?.qrUrl || '',
      });
    }
    sum.differenceTotal = round2(sum.dukkanSalesTotal - (sum.etaAcceptedTotal + sum.etaSubmittedTotal));
    return sum;
  }

  /** @type {any} */
  let bgTimer = null;
  function startWorker() {
    if (bgTimer) return;
    bgTimer = setInterval(() => {
      const rt = resolveEtaRuntime(data, env);
      if (!rt.autoSubmit) return;
      if (!rt.credentialsConfigured && !rt.posAuthConfigured) return;
      processQueue({ limit: 15 }).catch(() => {});
    }, 60_000);
    bgTimer.unref?.();
  }
  function stopWorker() {
    if (bgTimer) {
      clearInterval(bgTimer);
      bgTimer = null;
    }
  }

  return {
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
  };
}
