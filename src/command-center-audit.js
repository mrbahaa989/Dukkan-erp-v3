// Dukkan Executive Command Center — Accountant Pack, Fraud Radar & Integrity Auditor.
// Extracted from src/command-center.js for modularity.
import { toMinor, fromMinor, multiplyToMinor, round2, PIASTER_SCALE } from './money.js';
import { verifyAuditChain } from './audit-shifts.js';

const DAY_MS = 864e5;
const MONTH_RE = /^\d{4}-\d{2}$/;

export function createCommandAudit({ data, dayOf, today, cached, isPeriodLocked }) {
  // ------------------------------------------------------------------ Accountant Pack
  function computeAccountantPack(monthStr = '') {
    const month = MONTH_RE.test(monthStr) ? monthStr : today().slice(0, 7);
    const sales = (data.sales || []).filter((s) => dayOf(s.at).slice(0, 7) === month);
    const expenses = (data.expenses || []).filter((e) => !e.voided && dayOf(e.at).slice(0, 7) === month);
    let revMinor = 0,
      taxMinor = 0,
      discMinor = 0,
      cogsMinor = 0,
      refundMinor = 0,
      invoiceCount = 0,
      refundCount = 0;
    const byMethod = { cash: 0, card: 0, wallet: 0, transfer: 0, credit: 0, other: 0 };
    const prodMap = new Map((data.products || []).map((p) => [p.id, p]));

    for (const s of sales) {
      const totM = toMinor(s.total || 0);
      if (s.refunded) {
        refundMinor += totM;
        refundCount += 1;
        continue;
      }
      const tM = toMinor(s.tax || 0);
      revMinor += Math.max(0, totM - tM);
      taxMinor += tM;
      discMinor += toMinor(s.discount || 0);
      invoiceCount += 1;
      const mKey = Object.prototype.hasOwnProperty.call(byMethod, s.method) ? s.method : 'other';
      byMethod[mKey] += totM;
      for (const l of s.items || []) {
        cogsMinor += multiplyToMinor(l.qty, l.cost ?? prodMap.get(l.productId)?.cost ?? 0, PIASTER_SCALE);
      }
    }
    const expMinor = expenses.reduce((a, e) => a + toMinor(e.amount || 0), 0);
    const grossProfitMinor = revMinor - cogsMinor;
    const netProfitMinor = grossProfitMinor - expMinor;

    const saleIds = new Set(sales.filter((s) => !s.refunded).map((s) => s.id));
    let etaAccepted = 0,
      etaPending = 0,
      etaRejected = 0;
    for (const q of data.etaQueue || []) {
      if (!saleIds.has(q.saleId) || q.docKind === 'refund') continue;
      if (q.status === 'valid' || q.status === 'submitted') etaAccepted += 1;
      else if (q.status === 'queued') etaPending += 1;
      else if (q.status === 'invalid' || q.status === 'error') etaRejected += 1;
    }

    const locked = isPeriodLocked(data, `${month}-15`, dayOf);
    const auditRes = verifyAuditChain(data);
    const checklist = [
      { key: 'audit', label: 'سلسلة التدقيق الأمني SHA-256 سليمة', ok: auditRes.ok },
      { key: 'eta', label: 'لا توجد فواتير ضريبية مرفوضة في الشهر', ok: etaRejected === 0 },
      {
        key: 'shifts',
        label: 'لا توجد ورديات مفتوحة معلّقة',
        ok: !(data.shifts || []).some((sh) => sh.status === 'open'),
      },
      {
        key: 'taxId',
        label: 'الرقم الضريبي للمنشأة مسجل',
        ok: /^\d{9}$/.test(String(data.settings?.taxId || '').replace(/\D/g, '')),
      },
    ];

    return {
      month,
      locked: Boolean(locked),
      lockInfo: locked,
      summary: {
        invoiceCount,
        refundCount,
        netRevenue: fromMinor(revMinor),
        vatOutput: fromMinor(taxMinor),
        discounts: fromMinor(discMinor),
        cogs: fromMinor(cogsMinor),
        grossProfit: fromMinor(grossProfitMinor),
        expenses: fromMinor(expMinor),
        netProfit: fromMinor(netProfitMinor),
        refundsTotal: fromMinor(refundMinor),
      },
      paymentBreakdown: Object.fromEntries(Object.entries(byMethod).map(([k, v]) => [k, fromMinor(v)])),
      eta: { accepted: etaAccepted, pending: etaPending, rejected: etaRejected },
      checklist,
      readyToClose: checklist.every((c) => c.ok),
      lockedPeriods: data.lockedPeriods.slice(0, 24),
    };
  }

  // ------------------------------------------------------------------ Fraud & Loss Prevention Radar
  function computeRadar() {
    return cached('radar', () => {
      const d30 = dayOf(new Date(Date.now() - 29 * DAY_MS).toISOString());
      const todayStr = today();
      const prodMap = new Map((data.products || []).map((p) => [p.id, p]));
      const byStaff = new Map();
      const alerts = [];

      let shopSubM = 0,
        shopDiscM = 0;
      for (const s of data.sales || []) {
        const d = dayOf(s.at);
        if (d < d30 || d > todayStr) continue;
        const actor = s.by || 'owner';
        const st = byStaff.get(actor) || {
          actor,
          invoices: 0,
          refunds: 0,
          subM: 0,
          discM: 0,
          belowCostLines: 0,
          refundM: 0,
          priceOverrides: 0,
        };
        if (s.refunded) {
          st.refunds += 1;
          st.refundM += toMinor(s.total || 0);
        } else {
          st.invoices += 1;
          const sm = toMinor(s.subtotal || 0);
          const dm = toMinor(s.discount || 0);
          st.subM += sm;
          st.discM += dm;
          shopSubM += sm;
          shopDiscM += dm;
          for (const l of s.items || []) {
            const p = prodMap.get(l.productId);
            const costM = toMinor(l.cost ?? p?.cost ?? 0);
            const priceM = toMinor(l.price || 0);
            if (costM > 0 && priceM < costM) {
              st.belowCostLines += 1;
              alerts.push({
                level: 'bad',
                kind: 'below_cost',
                actor,
                at: s.at,
                ref: `#${s.no}`,
                text: `بيع الصنف «${l.name}» بأقل من التكلفة (${fromMinor(priceM)} < ${fromMinor(costM)})`,
              });
            }
            if (p && p.price > 0 && Math.abs(priceM - toMinor(p.price)) >= 100 && !s.couponCode) {
              st.priceOverrides += 1;
            }
          }
        }
        byStaff.set(actor, st);
      }

      const shopDiscPct = shopSubM > 0 ? (shopDiscM / shopSubM) * 100 : 0;
      const staffScores = [...byStaff.values()]
        .map((st) => {
          const discPct = st.subM > 0 ? round2((st.discM / st.subM) * 100) : 0;
          const totalOps = st.invoices + st.refunds;
          const refundPct = totalOps > 0 ? round2((st.refunds / totalOps) * 100) : 0;
          let risk = 0;
          const reasons = [];
          if (st.belowCostLines > 0) {
            risk += Math.min(40, st.belowCostLines * 15);
            reasons.push(`${st.belowCostLines} بيع أقل من التكلفة`);
          }
          if (st.invoices >= 3 && discPct >= 12 && discPct > shopDiscPct * 1.8) {
            risk += 25;
            reasons.push(`خصومات مرتفعة (${discPct}%)`);
          }
          if (totalOps >= 4 && refundPct >= 15) {
            risk += 25;
            reasons.push(`نسبة مرتجعات عالية (${refundPct}%)`);
          }
          if (st.priceOverrides >= 3) {
            risk += 15;
            reasons.push(`${st.priceOverrides} تعديل سعر يدوي`);
          }
          risk = Math.min(100, risk);
          if (risk >= 40) {
            alerts.push({
              level: risk >= 65 ? 'bad' : 'warn',
              kind: 'staff_risk',
              actor: st.actor,
              at: todayStr,
              ref: st.actor,
              text: `${st.actor}: مؤشر خطورة ${risk}/100 (${reasons.join(' · ')})`,
            });
          }
          return {
            actor: st.actor,
            invoices: st.invoices,
            refunds: st.refunds,
            discountPct: discPct,
            refundPct,
            belowCostLines: st.belowCostLines,
            priceOverrides: st.priceOverrides,
            riskScore: risk,
            reasons,
            level: risk >= 65 ? 'high' : risk >= 35 ? 'medium' : 'low',
          };
        })
        .sort((a, b) => b.riskScore - a.riskScore);

      const overallRisk = staffScores.length
        ? Math.round(staffScores.reduce((a, x) => a + x.riskScore, 0) / staffScores.length)
        : 0;
      const auditOk = verifyAuditChain(data).ok;
      return {
        period: { from: d30, to: todayStr },
        overallRisk,
        securityScore: auditOk ? Math.max(0, 100 - overallRisk) : 0,
        auditChainOk: auditOk,
        avgDiscountPct: round2(shopDiscPct),
        staffScores,
        alerts: alerts.slice(0, 25),
      };
    });
  }

  // ------------------------------------------------------------------ Zero-Error Integrity Auditor
  function computeIntegrity() {
    const checks = [];
    const findings = [];

    let badSales = 0;
    for (const s of data.sales || []) {
      const sumLinesM = (s.items || []).reduce((a, l) => a + multiplyToMinor(l.qty, l.price, PIASTER_SCALE), 0);
      const subM = toMinor(s.subtotal ?? fromMinor(sumLinesM));
      const discM = toMinor(s.discount || 0);
      const taxM = toMinor(s.tax || 0);
      const totM = toMinor(s.total || 0);
      const inclOk = Math.abs(subM - discM - totM) <= 1;
      const exclOk = Math.abs(subM - discM + taxM - totM) <= 1;
      if (sumLinesM > 0 && !inclOk && !exclOk) {
        badSales += 1;
        if (findings.length < 15)
          findings.push({
            area: 'sales',
            ref: `#${s.no}`,
            message: `فرق حسابي في الفاتورة #${s.no}: ${fromMinor(totM)} مقابل السطور ${fromMinor(sumLinesM)}`,
          });
      }
    }
    checks.push({
      key: 'sales_math',
      label: 'تطابق حسابات جميع الفواتير بالقرش',
      ok: badSales === 0,
      count: (data.sales || []).length,
      errors: badSales,
    });

    let unbalancedJournals = 0;
    for (const je of data.journalEntries || []) {
      const dM = (je.lines || []).reduce((a, l) => a + toMinor(l.debit || 0), 0);
      const cM = (je.lines || []).reduce((a, l) => a + toMinor(l.credit || 0), 0);
      if (dM !== cM) {
        unbalancedJournals += 1;
        if (findings.length < 15)
          findings.push({
            area: 'journal',
            ref: je.id,
            message: `قيد غير متوازن (${fromMinor(dM)} مدين مقابل ${fromMinor(cM)} دائن)`,
          });
      }
    }
    checks.push({
      key: 'journal_balance',
      label: 'توازن القيود المحاسبية (المدين = الدائن)',
      ok: unbalancedJournals === 0,
      count: (data.journalEntries || []).length,
      errors: unbalancedJournals,
    });

    const skuSeen = new Set();
    let dupSkus = 0;
    for (const p of data.products || []) {
      if (p.active === false) continue;
      const k = String(p.sku || '')
        .trim()
        .toLowerCase();
      if (!k) continue;
      if (skuSeen.has(k)) {
        dupSkus += 1;
        if (findings.length < 15) findings.push({ area: 'catalog', ref: k, message: `كود SKU مكرر: ${k}` });
      }
      skuSeen.add(k);
    }
    checks.push({
      key: 'unique_sku',
      label: 'تفرد أكواد المنتجات (SKU / PLU)',
      ok: dupSkus === 0,
      count: skuSeen.size,
      errors: dupSkus,
    });

    const audit = verifyAuditChain(data);
    checks.push({
      key: 'audit_chain',
      label: 'سلامة سلسلة التدقيق المشفرة SHA-256',
      ok: audit.ok,
      count: audit.checked || 0,
      errors: audit.ok ? 0 : 1,
    });
    if (!audit.ok)
      findings.push({
        area: 'audit',
        ref: audit.brokenAt || 'chain',
        message: audit.reason || 'تم رصد خلل في سلسلة التدقيق',
      });

    const etaErrors = (data.etaQueue || []).filter((q) => q.status === 'invalid' || q.status === 'error').length;
    checks.push({
      key: 'eta_queue',
      label: 'سلامة طابور الفواتير والإيصالات الضريبية',
      ok: etaErrors === 0,
      count: (data.etaQueue || []).length,
      errors: etaErrors,
    });

    const passed = checks.filter((c) => c.ok).length;
    return {
      ok: passed === checks.length,
      healthScore: Math.round((passed / checks.length) * 100),
      checkedAt: new Date().toISOString(),
      checks,
      findings,
      lockedPeriodsCount: (data.lockedPeriods || []).filter((x) => x.active !== false).length,
    };
  }

  return { computeAccountantPack, computeRadar, computeIntegrity };
}
