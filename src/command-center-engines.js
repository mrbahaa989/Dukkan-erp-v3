// Dukkan Command Center analytical engines: Smart CFO, Branch Rebalance, and Win-Back/Loyalty RFM.
import { toMinor, fromMinor, multiplyToMinor, roundHalfUp, round2, round3, PIASTER_SCALE } from './money.js';
import { getWarehouseStock } from './warehouses.js';

const DAY_MS = 864e5;

export function createCommandEngines({ data, dayOf, today, cached }) {
  // ------------------------------------------------------------------ 1. Smart CFO Engine
  function computeCfo() {
    return cached('cfo', () => {
      const nowMs = Date.now();
      const todayStr = today();
      const d7 = dayOf(new Date(nowMs - 6 * DAY_MS).toISOString());
      const d30 = dayOf(new Date(nowMs - 29 * DAY_MS).toISOString());
      const d60 = dayOf(new Date(nowMs - 59 * DAY_MS).toISOString());
      const d45 = dayOf(new Date(nowMs - 44 * DAY_MS).toISOString());

      let rev30 = 0,
        cost30 = 0,
        disc30 = 0,
        tax30 = 0,
        count30 = 0;
      let revPrev30 = 0,
        rev7 = 0,
        revToday = 0;
      let refunds30 = 0,
        refundsCount30 = 0;
      const lastSoldByProd = new Map();
      const qty30ByProd = new Map();
      const prodStats = new Map();
      const catStats = new Map();
      const prodMap = new Map((data.products || []).map((p) => [p.id, p]));

      for (const s of data.sales || []) {
        const d = dayOf(s.at);
        const totMinor = toMinor(s.total || 0);
        const taxMinor = toMinor(s.tax || 0);
        const netMinor = Math.max(0, totMinor - taxMinor);
        if (s.refunded) {
          if (d >= d30 && d <= todayStr) {
            refunds30 += totMinor;
            refundsCount30 += 1;
          }
          continue;
        }
        if (d >= d60 && d < d30) revPrev30 += netMinor;
        if (d >= d30 && d <= todayStr) {
          rev30 += netMinor;
          tax30 += taxMinor;
          disc30 += toMinor(s.discount || 0);
          count30 += 1;
          if (d >= d7) rev7 += netMinor;
          if (d === todayStr) revToday += netMinor;
          const subMinor = toMinor(s.subtotal || 0);
          const ratio = subMinor > 0 ? netMinor / subMinor : 1;
          for (const item of s.items || []) {
            const lineGross = multiplyToMinor(item.qty, item.price, PIASTER_SCALE);
            const lineNet = roundHalfUp(lineGross * ratio);
            const lineCost = multiplyToMinor(
              item.qty,
              item.cost ?? prodMap.get(item.productId)?.cost ?? 0,
              PIASTER_SCALE
            );
            cost30 += lineCost;
            const prevLast = lastSoldByProd.get(item.productId) || '';
            if (d > prevLast) lastSoldByProd.set(item.productId, d);
            qty30ByProd.set(item.productId, round3((qty30ByProd.get(item.productId) || 0) + Number(item.qty || 0)));

            const ps = prodStats.get(item.productId) || {
              id: item.productId,
              name: item.name,
              revMinor: 0,
              costMinor: 0,
              qty: 0,
            };
            ps.revMinor += lineNet;
            ps.costMinor += lineCost;
            ps.qty = round3(ps.qty + Number(item.qty || 0));
            prodStats.set(item.productId, ps);

            const cat = prodMap.get(item.productId)?.category || 'عام';
            const cs = catStats.get(cat) || { category: cat, revMinor: 0, costMinor: 0 };
            cs.revMinor += lineNet;
            cs.costMinor += lineCost;
            catStats.set(cat, cs);
          }
        } else if (d < d30) {
          for (const item of s.items || []) {
            const prevLast = lastSoldByProd.get(item.productId) || '';
            if (d > prevLast) lastSoldByProd.set(item.productId, d);
          }
        }
      }

      let exp30 = 0;
      for (const e of data.expenses || []) {
        if (e.voided) continue;
        const d = dayOf(e.at);
        if (d >= d30 && d <= todayStr) exp30 += toMinor(e.amount || 0);
      }

      const grossProfit30 = rev30 - cost30;
      const netProfit30 = grossProfit30 - exp30;
      const marginPct = rev30 > 0 ? round2((grossProfit30 / rev30) * 100) : 0;
      const dailyRevAvg = roundHalfUp(rev30 / 30);
      const dailyExpAvg = roundHalfUp(exp30 / 30);
      const breakEvenDaily = marginPct > 0 ? roundHalfUp((dailyExpAvg * 100) / marginPct) : dailyExpAvg;
      const growthPct = revPrev30 > 0 ? round2(((rev30 - revPrev30) / revPrev30) * 100) : rev30 > 0 ? 100 : 0;

      // Receivables & Payables (integer piasters)
      let receivablesMinor = 0,
        payablesMinor = 0;
      for (const pt of data.parties || []) {
        const bal = toMinor(pt.balance || 0);
        if (pt.type === 'supplier') payablesMinor += Math.max(0, bal);
        else if (pt.type === 'customer' || pt.type === 'both') {
          if (bal > 0) receivablesMinor += bal;
          else payablesMinor += Math.abs(bal);
        }
      }

      // 30-day Cashflow projection (conservative: 60% receivable collection, 80% payable outflow)
      const projectedInflow30 = rev30 + roundHalfUp(receivablesMinor * 0.6);
      const projectedOutflow30 = cost30 + exp30 + roundHalfUp(payablesMinor * 0.8);
      const projectedNetCash30 = projectedInflow30 - projectedOutflow30;

      // Margin bleeders: items sold below cost or < 8% gross margin
      const marginBleeders = [...prodStats.values()]
        .map((p) => {
          const profitMinor = p.revMinor - p.costMinor;
          const mPct = p.revMinor > 0 ? round2((profitMinor / p.revMinor) * 100) : 0;
          return {
            productId: p.id,
            name: p.name,
            qty: p.qty,
            revenue: fromMinor(p.revMinor),
            cost: fromMinor(p.costMinor),
            profit: fromMinor(profitMinor),
            marginPct: mPct,
          };
        })
        .filter((p) => p.revenue > 0 && p.marginPct < 8)
        .sort((a, b) => a.profit - b.profit)
        .slice(0, 10);

      // Dead stock capital (> 45 days without sale and stock > 0)
      let deadCapitalMinor = 0;
      const deadStock = [];
      for (const p of data.products || []) {
        if (p.active === false || Number(p.stock || 0) <= 0) continue;
        const lastSold = lastSoldByProd.get(p.id) || '';
        const createdDay = p.createdAt ? dayOf(p.createdAt) : '';
        const idle = lastSold ? lastSold < d45 : createdDay ? createdDay < d45 : true;
        if (!idle) continue;
        const capMinor = multiplyToMinor(p.stock, p.cost || 0, PIASTER_SCALE);
        deadCapitalMinor += capMinor;
        const suggestPrice = p.price > 0 ? Math.max(round2(p.cost || 0), round2(p.price * 0.85)) : 0;
        deadStock.push({
          productId: p.id,
          name: p.name,
          sku: p.sku || '',
          stock: p.stock,
          costValue: fromMinor(capMinor),
          currentPrice: p.price || 0,
          suggestedClearancePrice: suggestPrice,
          lastSold: lastSold || 'لم يُبع بعد',
        });
      }
      deadStock.sort((a, b) => b.costValue - a.costValue);

      const categoryProfit = [...catStats.values()]
        .map((c) => ({
          category: c.category,
          revenue: fromMinor(c.revMinor),
          profit: fromMinor(c.revMinor - c.costMinor),
          marginPct: c.revMinor > 0 ? round2(((c.revMinor - c.costMinor) / c.revMinor) * 100) : 0,
        }))
        .sort((a, b) => b.profit - a.profit);

      const alerts = [];
      if (marginBleeders.some((x) => x.profit < 0)) {
        alerts.push({
          level: 'bad',
          text: `يوجد ${marginBleeders.filter((x) => x.profit < 0).length} صنف يُباع بأقل من سعر التكلفة في آخر 30 يوم.`,
        });
      }
      if (deadCapitalMinor > 0) {
        alerts.push({
          level: 'warn',
          text: `رأس مال مجمد بقيمة ${fromMinor(deadCapitalMinor).toLocaleString('en-US')} ج.م في ${deadStock.length} صنف راكد منذ أكثر من 45 يوم.`,
        });
      }
      if (netProfit30 < 0) {
        alerts.push({
          level: 'bad',
          text: `صافي الربح التشغيلي سالب في آخر 30 يوم (${fromMinor(netProfit30).toLocaleString('en-US')} ج.م). راجع المصروفات والخصومات.`,
        });
      }
      if (revToday < breakEvenDaily && breakEvenDaily > 0) {
        alerts.push({
          level: 'info',
          text: `مبيعات اليوم أقل من نقطة التعادل اليومية (${fromMinor(breakEvenDaily).toLocaleString('en-US')} ج.م).`,
        });
      }

      return {
        period: { from: d30, to: todayStr },
        kpis: {
          revenue30: fromMinor(rev30),
          grossProfit30: fromMinor(grossProfit30),
          expenses30: fromMinor(exp30),
          netProfit30: fromMinor(netProfit30),
          discount30: fromMinor(disc30),
          tax30: fromMinor(tax30),
          refunds30: fromMinor(refunds30),
          refundsCount30,
          invoices30: count30,
          marginPct,
          growthPct,
          revToday: fromMinor(revToday),
          rev7: fromMinor(rev7),
          dailyAvg: fromMinor(dailyRevAvg),
          breakEvenDaily: fromMinor(breakEvenDaily),
          breakEvenHitPct: breakEvenDaily > 0 ? round2((revToday / breakEvenDaily) * 100) : 100,
        },
        cashflow: {
          receivables: fromMinor(receivablesMinor),
          payables: fromMinor(payablesMinor),
          projectedInflow30: fromMinor(projectedInflow30),
          projectedOutflow30: fromMinor(projectedOutflow30),
          projectedNetCash30: fromMinor(projectedNetCash30),
        },
        marginBleeders,
        deadStock: deadStock.slice(0, 15),
        deadCapital: fromMinor(deadCapitalMinor),
        categoryProfit,
        alerts,
      };
    });
  }

  // ------------------------------------------------------------------ 2. Branch Rebalance Hub
  function computeBranches() {
    return cached('branches', () => {
      const todayStr = today();
      const d30 = dayOf(new Date(Date.now() - 29 * DAY_MS).toISOString());
      const warehouses = (data.warehouses || []).filter((w) => w && w.active !== false);
      const list = warehouses.length
        ? warehouses
        : [{ id: '__main__', name: 'الفرع الرئيسي', code: 'MAIN', active: true }];
      const stats = new Map(
        list.map((w) => [
          w.id,
          {
            id: w.id,
            name: w.name,
            code: w.code || '',
            revMinor: 0,
            costMinor: 0,
            refundMinor: 0,
            invoices: 0,
            refunds: 0,
            shiftVarianceMinor: 0,
          },
        ])
      );
      const prodMap = new Map((data.products || []).map((p) => [p.id, p]));
      const qtyByWhProd = new Map();

      for (const s of data.sales || []) {
        const d = dayOf(s.at);
        if (d < d30 || d > todayStr) continue;
        const wid = stats.has(s.warehouseId) ? s.warehouseId : list[0].id;
        const st = stats.get(wid);
        const totMinor = toMinor(s.total || 0);
        const netMinor = Math.max(0, totMinor - toMinor(s.tax || 0));
        if (s.refunded) {
          st.refunds += 1;
          st.refundMinor += totMinor;
          continue;
        }
        st.invoices += 1;
        st.revMinor += netMinor;
        for (const l of s.items || []) {
          st.costMinor += multiplyToMinor(l.qty, l.cost ?? prodMap.get(l.productId)?.cost ?? 0, PIASTER_SCALE);
          const k = `${wid}|${l.productId}`;
          qtyByWhProd.set(k, round3((qtyByWhProd.get(k) || 0) + Number(l.qty || 0)));
        }
      }

      for (const sh of data.shifts || []) {
        if (sh.status !== 'closed') continue;
        const d = sh.closedAt ? dayOf(sh.closedAt) : '';
        if (d < d30) continue;
        const wid = stats.has(sh.warehouseId) ? sh.warehouseId : list[0].id;
        stats.get(wid).shiftVarianceMinor += toMinor(sh.difference || sh.variance || 0);
      }

      const leaderboard = [...stats.values()]
        .map((s) => ({
          id: s.id,
          name: s.name,
          code: s.code,
          invoices: s.invoices,
          refunds: s.refunds,
          revenue: fromMinor(s.revMinor),
          profit: fromMinor(s.revMinor - s.costMinor),
          marginPct: s.revMinor > 0 ? round2(((s.revMinor - s.costMinor) / s.revMinor) * 100) : 0,
          refundValue: fromMinor(s.refundMinor),
          shiftVariance: fromMinor(s.shiftVarianceMinor),
        }))
        .sort((a, b) => b.revenue - a.revenue);

      // Rebalance suggestions across real branches when >= 2 warehouses exist
      const suggestions = [];
      if (warehouses.length >= 2) {
        for (const p of data.products || []) {
          if (p.active === false) continue;
          const stockMap = p.stocks && typeof p.stocks === 'object' ? p.stocks : null;
          if (!stockMap) continue;
          const branchRows = warehouses.map((w) => ({
            id: w.id,
            name: w.name,
            stock: getWarehouseStock(p, w.id),
            sold30: round3(qtyByWhProd.get(`${w.id}|${p.id}`) || 0),
          }));
          const donors = branchRows
            .filter((b) => b.stock >= 10 && b.stock > Math.max(8, b.sold30 * 1.5))
            .sort((a, b) => b.stock - a.stock);
          const receivers = branchRows
            .filter((b) => b.sold30 >= 3 && b.stock <= Math.max(2, p.minStock || 3))
            .sort((a, b) => a.stock - b.stock);
          if (donors.length && receivers.length && donors[0].id !== receivers[0].id) {
            const qty = Math.max(1, Math.min(Math.floor(donors[0].stock / 2), Math.ceil(receivers[0].sold30 / 2)));
            suggestions.push({
              productId: p.id,
              name: p.name,
              sku: p.sku || '',
              fromId: donors[0].id,
              fromName: donors[0].name,
              fromStock: donors[0].stock,
              toId: receivers[0].id,
              toName: receivers[0].name,
              toStock: receivers[0].stock,
              qty,
            });
          }
          if (suggestions.length >= 12) break;
        }
      }

      return {
        period: { from: d30, to: todayStr },
        branchCount: warehouses.length || 1,
        leaderboard,
        suggestions,
        recentTransfers: (data.transfers || []).slice(-10).reverse(),
      };
    });
  }

  // ------------------------------------------------------------------ 3. Win-Back & Loyalty Engine
  function computeWinback() {
    return cached('winback', () => {
      const nowMs = Date.now();
      const byParty = new Map();
      for (const s of data.sales || []) {
        if (s.refunded) continue;
        const key = s.partyId || (s.customer && s.customer !== 'عميل نقدي' ? `name:${s.customer}` : '');
        if (!key) continue;
        const rec = byParty.get(key) || {
          key,
          partyId: s.partyId || '',
          name: s.customer || '',
          phone: '',
          orders: 0,
          spentMinor: 0,
          lastAt: s.at,
        };
        rec.orders += 1;
        rec.spentMinor += toMinor(s.total || 0);
        if (Date.parse(s.at) > Date.parse(rec.lastAt || 0)) rec.lastAt = s.at;
        byParty.set(key, rec);
      }
      for (const p of data.parties || []) {
        if (p.type === 'supplier') continue;
        const rec = byParty.get(p.id) || byParty.get(`name:${p.name}`);
        if (rec) {
          rec.phone = p.phone || '';
          rec.partyId = p.id;
        }
      }

      const vip = [],
        active = [],
        atRisk = [],
        dormant = [];
      for (const c of byParty.values()) {
        const daysIdle = Math.max(0, Math.floor((nowMs - Date.parse(c.lastAt || nowMs)) / DAY_MS));
        const row = {
          partyId: c.partyId,
          name: c.name || 'عميل',
          phone: c.phone || '',
          orders: c.orders,
          totalSpent: fromMinor(c.spentMinor),
          daysIdle,
          lastAt: c.lastAt,
        };
        if (daysIdle >= 60) dormant.push(row);
        else if (daysIdle >= 30) atRisk.push(row);
        else if (c.orders >= 4 || c.spentMinor >= 300_000) vip.push(row);
        else active.push(row);
      }
      const sortSpend = (a, b) => b.totalSpent - a.totalSpent;
      vip.sort(sortSpend);
      atRisk.sort(sortSpend);
      dormant.sort(sortSpend);
      active.sort(sortSpend);

      const biz = data.settings?.businessName || 'متجرنا';
      return {
        segments: {
          vip: {
            count: vip.length,
            totalValue: fromMinor(vip.reduce((a, x) => a + toMinor(x.totalSpent), 0)),
            customers: vip.slice(0, 15),
          },
          active: {
            count: active.length,
            totalValue: fromMinor(active.reduce((a, x) => a + toMinor(x.totalSpent), 0)),
            customers: active.slice(0, 10),
          },
          atRisk: {
            count: atRisk.length,
            totalValue: fromMinor(atRisk.reduce((a, x) => a + toMinor(x.totalSpent), 0)),
            customers: atRisk.slice(0, 20),
          },
          dormant: {
            count: dormant.length,
            totalValue: fromMinor(dormant.reduce((a, x) => a + toMinor(x.totalSpent), 0)),
            customers: dormant.slice(0, 20),
          },
        },
        campaigns: data.winbackCampaigns.slice(0, 20),
        defaultTemplate: `أهلًا {NAME}، وحشتنا في ${biz}! جهّزنا لك خصم خاص {PCT}% بكود: {CODE} صالح لمدة {DAYS} يوم. شرفنا بزيارتك أو اطلب أونلاين الآن.`,
      };
    });
  }

  return { computeCfo, computeBranches, computeWinback };
}
