// CRM Growth analytics engine: RFM segmentation, Market Basket cross-sell, Customer 360°, and Next Best Actions.
// Extracted from crm-growth.js to keep campaign/loyalty mutations cleanly separated from read-heavy analytics.
import { round2 as r2 } from './money.js';
import { dayIn, resolveShopTimeZone } from './day.js';

const DAY_MS = 86_400_000;

function scoreQuintile(value, sortedValues, invert = false) {
  if (!sortedValues.length) return 1;
  let below = 0;
  for (const v of sortedValues) {
    if (v <= value) below += 1;
  }
  const rank = Math.min(5, Math.max(1, Math.ceil((below / sortedValues.length) * 5)));
  return invert ? 6 - rank : rank;
}

function dayDiff(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.round((b - a) / DAY_MS);
}

/**
 * @param {{
 *   ensureCrmGrowthState: (data: any) => any,
 *   resolveLoyaltyTier: (totalSpend: number) => any,
 *   makeReferralCode: (party: any) => string,
 *   isCustomerOptedOut: (data: any, opts?: { partyId?: string, phone?: string }) => boolean,
 *   CRM_SEGMENTS: Array<{ key: string, label: string, tone: string }>,
 * }} deps
 */
export function createCrmGrowthAnalytics({
  ensureCrmGrowthState,
  resolveLoyaltyTier,
  makeReferralCode,
  isCustomerOptedOut,
  CRM_SEGMENTS,
}) {
  function computeRfmSegments(data, now = Date.now()) {
    ensureCrmGrowthState(data);
    const tz = resolveShopTimeZone(data);
    const today = dayIn(tz, now);
    const customers = data.parties.filter((p) => p.type === 'customer' && p.active !== false);
    const salesByParty = new Map();

    for (const s of data.sales) {
      if (s.refunded || !s.partyId) continue;
      const arr = salesByParty.get(s.partyId) || [];
      arr.push(s);
      salesByParty.set(s.partyId, arr);
    }

    const rawRows = customers.map((p) => {
      const list = salesByParty.get(p.id) || [];
      let totalSpent = 0;
      let lastDay = '';
      let firstDay = '';
      const itemMap = new Map();
      for (const s of list) {
        totalSpent += Number(s.total) || 0;
        const d = dayIn(tz, s.at || now);
        if (!lastDay || d > lastDay) lastDay = d;
        if (!firstDay || d < firstDay) firstDay = d;
        for (const it of s.items || []) {
          if (!it?.productId) continue;
          const prev = itemMap.get(it.productId) || {
            productId: it.productId,
            name: it.name || 'صنف',
            qty: 0,
            spent: 0,
          };
          prev.qty += Number(it.qty) || 0;
          prev.spent = r2(prev.spent + (Number(it.qty) || 0) * (Number(it.price) || 0));
          itemMap.set(it.productId, prev);
        }
      }
      const ordersCount = list.length;
      const daysSinceLast = lastDay ? Math.max(0, dayDiff(lastDay, today)) : 9999;
      const daysSinceFirst = firstDay ? Math.max(0, dayDiff(firstDay, today)) : 9999;
      const avgTicket = ordersCount ? r2(totalSpent / ordersCount) : 0;
      const favoriteProducts = [...itemMap.values()].sort((a, b) => b.spent - a.spent).slice(0, 3);
      const tier = resolveLoyaltyTier(totalSpent);
      return {
        party: p,
        ordersCount,
        totalSpent: r2(totalSpent),
        avgTicket,
        lastDay,
        firstDay,
        daysSinceLast,
        daysSinceFirst,
        favoriteProducts,
        tier,
      };
    });

    const activeRows = rawRows.filter((r) => r.ordersCount > 0);
    const recencySorted = activeRows.map((r) => r.daysSinceLast).sort((a, b) => a - b);
    const freqSorted = activeRows.map((r) => r.ordersCount).sort((a, b) => a - b);
    const monSorted = activeRows.map((r) => r.totalSpent).sort((a, b) => a - b);

    const summaryMap = new Map(CRM_SEGMENTS.map((s) => [s.key, { ...s, count: 0, revenue: 0 }]));
    const enriched = rawRows.map((row) => {
      const rScore = row.ordersCount ? scoreQuintile(row.daysSinceLast, recencySorted, true) : 1;
      const fScore = row.ordersCount ? scoreQuintile(row.ordersCount, freqSorted, false) : 1;
      const mScore = row.ordersCount ? scoreQuintile(row.totalSpent, monSorted, false) : 1;
      const balance = r2(row.party.balance || 0);
      const optedOut = isCustomerOptedOut(data, { partyId: row.party.id, phone: row.party.phone });

      let segment = 'dormant';
      if (balance > 0 && row.daysSinceLast >= 14) {
        segment = 'debtor';
      } else if (row.ordersCount === 0) {
        segment = balance > 0 ? 'debtor' : 'dormant';
      } else if (row.daysSinceLast > 60) {
        segment = 'dormant';
      } else if (row.daysSinceLast >= 21 && (row.ordersCount >= 2 || row.totalSpent >= 500)) {
        segment = 'at_risk';
      } else if (mScore >= 4 && rScore >= 3 && row.ordersCount >= 2) {
        segment = 'vip';
      } else if (row.ordersCount >= 3 && row.daysSinceLast <= 30) {
        segment = 'loyal';
      } else if (row.daysSinceFirst <= 21 && row.ordersCount <= 2) {
        segment = 'new';
      } else {
        segment = 'regular';
      }

      const bucket = summaryMap.get(segment);
      if (bucket) {
        bucket.count += 1;
        bucket.revenue = r2(bucket.revenue + row.totalSpent);
      }

      return {
        id: row.party.id,
        code: row.party.code || '',
        name: row.party.name,
        phone: row.party.phone || '',
        balance,
        points: Number(row.party.points) || 0,
        referralCode: row.party.referralCode || makeReferralCode(row.party),
        ordersCount: row.ordersCount,
        totalSpent: row.totalSpent,
        avgTicket: row.avgTicket,
        lastDay: row.lastDay,
        daysSinceLast: row.daysSinceLast === 9999 ? null : row.daysSinceLast,
        rScore,
        fScore,
        mScore,
        rfmScore: rScore + fScore + mScore,
        segment,
        segmentLabel: summaryMap.get(segment)?.label || segment,
        tier: row.tier,
        favoriteProducts: row.favoriteProducts,
        optedOut,
        marketingConsent: !optedOut,
      };
    });

    enriched.sort((a, b) => b.totalSpent - a.totalSpent || b.ordersCount - a.ordersCount);
    const totalRevenue = r2(enriched.reduce((s, c) => s + c.totalSpent, 0));
    const repeatCount = enriched.filter((c) => c.ordersCount >= 2).length;
    const activeCount = enriched.filter((c) => c.ordersCount >= 1).length;
    return {
      asOfDay: today,
      timeZone: tz,
      customers: enriched,
      segments: [...summaryMap.values()],
      summary: {
        totalCustomers: enriched.length,
        activeCustomers: activeCount,
        repeatCustomers: repeatCount,
        repeatRate: activeCount ? r2((repeatCount / activeCount) * 100) : 0,
        totalRevenue,
        avgCustomerValue: activeCount ? r2(totalRevenue / activeCount) : 0,
        optedOutCount: enriched.filter((c) => c.optedOut).length,
        vipCount: summaryMap.get('vip')?.count || 0,
        atRiskCount: summaryMap.get('at_risk')?.count || 0,
        atRiskRevenue: summaryMap.get('at_risk')?.revenue || 0,
        dormantCount: summaryMap.get('dormant')?.count || 0,
        debtorCount: summaryMap.get('debtor')?.count || 0,
      },
    };
  }

  /**
   * @param {any} data
   * @param {{ productIds?: string[], limit?: number, days?: number, now?: number }} [opts]
   */
  function computeCrossSellPairs(data, { productIds = [], limit = 5, days = 90, now = Date.now() } = {}) {
    ensureCrmGrowthState(data);
    const tz = resolveShopTimeZone(data);
    const since = dayIn(tz, now - days * DAY_MS);
    const prodById = new Map(data.products.filter((p) => p.active !== false).map((p) => [p.id, p]));
    const pairCounts = new Map();
    const itemCounts = new Map();

    for (const s of data.sales) {
      if (s.refunded) continue;
      const d = dayIn(tz, s.at || now);
      if (d < since) continue;
      const uniq = [...new Set((s.items || []).map((i) => i.productId).filter((id) => id && prodById.has(id)))];
      if (uniq.length < 2) {
        if (uniq.length === 1) itemCounts.set(uniq[0], (itemCounts.get(uniq[0]) || 0) + 1);
        continue;
      }
      for (const id of uniq) itemCounts.set(id, (itemCounts.get(id) || 0) + 1);
      for (let i = 0; i < uniq.length; i += 1) {
        for (let j = i + 1; j < uniq.length; j += 1) {
          const a = uniq[i] < uniq[j] ? uniq[i] : uniq[j];
          const b = uniq[i] < uniq[j] ? uniq[j] : uniq[i];
          const key = `${a}|${b}`;
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }
    }

    const cartSet = new Set((productIds || []).filter(Boolean));
    if (cartSet.size) {
      const scoreMap = new Map();
      for (const [key, count] of pairCounts.entries()) {
        const [a, b] = key.split('|');
        let target = null;
        let source = null;
        if (cartSet.has(a) && !cartSet.has(b)) {
          source = a;
          target = b;
        } else if (cartSet.has(b) && !cartSet.has(a)) {
          source = b;
          target = a;
        }
        if (!target) continue;
        const p = prodById.get(target);
        if (!p || (!data.settings.allowNegative && Number(p.stock) <= 0)) continue;
        const prev = scoreMap.get(target) || {
          productId: target,
          name: p.name,
          price: p.price,
          stock: p.stock,
          count: 0,
          pairedWith: [],
        };
        prev.count += count;
        const srcName = prodById.get(source)?.name;
        if (srcName && !prev.pairedWith.includes(srcName)) prev.pairedWith.push(srcName);
        scoreMap.set(target, prev);
      }
      return [...scoreMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
    }

    const rows = [];
    for (const [key, count] of pairCounts.entries()) {
      if (count < 2) continue;
      const [a, b] = key.split('|');
      const pa = prodById.get(a);
      const pb = prodById.get(b);
      if (!pa || !pb) continue;
      const denom = Math.max(1, Math.min(itemCounts.get(a) || 1, itemCounts.get(b) || 1));
      rows.push({
        productA: { id: pa.id, name: pa.name, price: pa.price },
        productB: { id: pb.id, name: pb.name, price: pb.price },
        count,
        confidence: Math.min(100, Math.round((count / denom) * 100)),
        bundleSuggestedPrice: r2((Number(pa.price) + Number(pb.price)) * 0.92),
      });
    }
    return rows.sort((x, y) => y.count - x.count || y.confidence - x.confidence).slice(0, limit);
  }

  function getCustomer360(data, partyId, now = Date.now()) {
    ensureCrmGrowthState(data);
    const party = data.parties.find((p) => p.id === partyId);
    if (!party) return null;
    const rfm = computeRfmSegments(data, now);
    const profile = rfm.customers.find((c) => c.id === partyId) || {
      id: party.id,
      code: party.code || '',
      name: party.name,
      phone: party.phone || '',
      balance: r2(party.balance || 0),
      points: Number(party.points) || 0,
      referralCode: party.referralCode || makeReferralCode(party),
      ordersCount: 0,
      totalSpent: 0,
      avgTicket: 0,
      lastDay: '',
      daysSinceLast: null,
      rScore: 1,
      fScore: 1,
      mScore: 1,
      rfmScore: 3,
      segment: 'dormant',
      segmentLabel: 'خامل',
      tier: resolveLoyaltyTier(0),
      favoriteProducts: [],
      optedOut: isCustomerOptedOut(data, { partyId: party.id, phone: party.phone }),
      marketingConsent: !isCustomerOptedOut(data, { partyId: party.id, phone: party.phone }),
    };

    const recentSales = data.sales
      .filter((s) => s.partyId === partyId)
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 15)
      .map((s) => ({
        id: s.id,
        no: s.no,
        total: r2(s.total),
        tax: r2(s.tax || 0),
        method: s.method,
        refunded: Boolean(s.refunded),
        at: s.at,
        itemsCount: (s.items || []).reduce((acc, i) => acc + (Number(i.qty) || 0), 0),
      }));

    const quotes = data.quotes
      .filter((q) => q.partyId === partyId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 10);
    const deals = data.deals
      .filter((d) => d.partyId === partyId)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .slice(0, 10);
    const tasks = data.crmTasks
      .filter((t) => t.partyId === partyId)
      .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    const interactions = data.interactions
      .filter((i) => i.partyId === partyId)
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 20);
    const loyaltyLedger = data.crmLoyaltyLedger
      .filter((l) => l.partyId === partyId)
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 20);
    const referrals = data.crmReferrals.filter((r) => r.referrerId === partyId);

    const favIds = (profile.favoriteProducts || []).map((f) => f.productId);
    const crossSell = favIds.length ? computeCrossSellPairs(data, { productIds: favIds, limit: 3, now }) : [];

    const recommendations = [];
    if (profile.segment === 'at_risk' || (profile.segment === 'vip' && (profile.daysSinceLast || 0) >= 18)) {
      recommendations.push('ابعت رسالة استعادة لطيفة بكوبون خصم مخصص لأن العميل لم يشترِ مؤخراً.');
    }
    if (profile.balance > 0) {
      recommendations.push(`عليه رصيد ${r2(profile.balance)} — أرسل تذكير سداد ودي مع خيارات الدفع السريع.`);
    }
    if (quotes.some((q) => q.status === 'open')) {
      recommendations.push('لديه عرض سعر مفتوح — تابعه اليوم لتحويله إلى فاتورة.');
    }
    if (crossSell.length) {
      recommendations.push(`اقترح عليه عند الزيارة القادمة: ${crossSell.map((c) => c.name).join('، ')}.`);
    }
    if (!recommendations.length) {
      recommendations.push('عميل مستقر — يمكنك دعوته لبرنامج إحالة الأصدقاء لمضاعفة المبيعات.');
    }

    return {
      party: {
        id: party.id,
        code: party.code || '',
        name: party.name,
        phone: party.phone || '',
        address: party.address || '',
        creditLimit: r2(party.creditLimit || 0),
        balance: r2(party.balance || 0),
        points: Number(party.points) || 0,
        referralCode: profile.referralCode,
        createdAt: party.createdAt,
      },
      rfm: profile,
      recentSales,
      quotes,
      deals,
      tasks,
      interactions,
      loyaltyLedger,
      referralsCount: referrals.length,
      crossSell,
      recommendations,
    };
  }

  function getNextBestActions(data, now = Date.now()) {
    ensureCrmGrowthState(data);
    const tz = resolveShopTimeZone(data);
    const today = dayIn(tz, now);
    const rfm = computeRfmSegments(data, now);
    const list = [];

    for (const t of data.crmTasks.filter((x) => x.status !== 'done' && x.dueDate && x.dueDate <= today).slice(0, 6)) {
      const p = data.parties.find((x) => x.id === t.partyId);
      list.push({
        id: `task:${t.id}`,
        priority: t.dueDate < today ? 'high' : 'medium',
        kind: 'task',
        title: `مهمة متابعة: ${t.title}`,
        detail: `${p?.name || 'عميل'} · موعد ${t.dueDate}`,
        partyId: t.partyId || '',
        phone: p?.phone || '',
        actionLabel: 'إنهاء',
        taskId: t.id,
      });
    }

    for (const c of rfm.customers
      .filter((x) => x.segment === 'at_risk' || (x.segment === 'vip' && (x.daysSinceLast || 0) >= 18))
      .slice(0, 6)) {
      list.push({
        id: `winback:${c.id}`,
        priority: c.segment === 'vip' ? 'high' : 'medium',
        kind: 'winback',
        title: `استعادة ${c.segment === 'vip' ? 'عميل VIP' : 'عميل متكرر'}: ${c.name}`,
        detail: `غائب منذ ${c.daysSinceLast || 0} يوم · إجمالي مشترياته ${r2(c.totalSpent)}`,
        partyId: c.id,
        phone: c.optedOut ? '' : c.phone,
        optedOut: c.optedOut,
        actionLabel: c.optedOut ? 'ملغى الاشتراك' : 'رسالة واتساب',
        templateKey: c.segment === 'vip' ? 'vip_exclusive' : 'winback_at_risk',
      });
    }

    for (const q of data.quotes.filter((x) => x.status === 'open').slice(0, 4)) {
      const p = data.parties.find((x) => x.id === q.partyId);
      const expired = q.validUntil && q.validUntil < today;
      list.push({
        id: `quote:${q.id}`,
        priority: expired ? 'high' : 'medium',
        kind: 'quote',
        title: `متابعة عرض سعر #${q.no}`,
        detail: `${p?.name || q.customerName || 'عميل'} · قيمة ${r2(q.total)}${expired ? ' (منتهي)' : ''}`,
        partyId: q.partyId || '',
        phone: p?.phone || '',
        actionLabel: 'فتح العرض',
        href: '#quotes',
      });
    }

    for (const d of data.deals.filter((x) => !['won', 'lost'].includes(x.stage))) {
      const stageDay = dayIn(tz, d.stageAt || d.updatedAt || d.createdAt || now);
      const stuckDays = dayDiff(stageDay, today);
      if (stuckDays >= 7) {
        const p = data.parties.find((x) => x.id === d.partyId);
        list.push({
          id: `deal:${d.id}`,
          priority: 'medium',
          kind: 'deal_stuck',
          title: `صفقة متوقفة منذ ${stuckDays} يوم: ${d.title}`,
          detail: `${p?.name || d.contactName || 'عميل'} · قيمة متوقعة ${r2(d.value)}`,
          partyId: d.partyId || '',
          phone: p?.phone || d.phone || '',
          actionLabel: 'تحديث الصفقة',
          href: '#deals',
        });
      }
    }

    for (const c of rfm.customers
      .filter((x) => x.balance > 0)
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 4)) {
      list.push({
        id: `debt:${c.id}`,
        priority: 'low',
        kind: 'debt',
        title: `تحصيل ودي من ${c.name}`,
        detail: `الرصيد المستحق: ${r2(c.balance)}`,
        partyId: c.id,
        phone: c.optedOut ? '' : c.phone,
        optedOut: c.optedOut,
        actionLabel: c.optedOut ? 'ملغى الاشتراك' : 'تذكير ودي',
        templateKey: 'friendly_collect',
      });
    }

    const order = { high: 0, medium: 1, low: 2 };
    return list.sort((a, b) => order[a.priority] - order[b.priority]).slice(0, 15);
  }

  return {
    computeRfmSegments,
    computeCrossSellPairs,
    getCustomer360,
    getNextBestActions,
  };
}
