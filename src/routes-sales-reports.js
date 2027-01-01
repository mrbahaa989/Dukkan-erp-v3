// Overview dashboard, period reports, and CSV export handlers extracted from src/routes-sales.js.
import { send } from './http.js';
import { getProfitSummary, getProductPerformance, productPerformanceToCsv } from './reports.js';
import { getRatingStats } from './commerce.js';
import { round2, multiplyToMinor, fromMinor, computeItemsCost, PIASTER_SCALE } from './money.js';
import { normalizeSku } from './sku.js';

function csvCell(v) {
  const s = String(v ?? '');
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function createSalesReportsHandler({ data, normDigits, low, report, dayOf, today, getDataVersion }) {
  let overviewCache = { key: '', value: null };

  return function handleSalesReports(req, res, url, p, method, owner, ownerOnly) {
    if (p === '/api/overview' && method === 'GET') {
      if (!owner) return ownerOnly();
      const t = today();
      const cacheKey = `${t}|${getDataVersion()}`;
      if (overviewCache.key === cacheKey && overviewCache.value) {
        return send(res, 200, overviewCache.value);
      }
      const days = [...Array(30)].map((_, i) => dayOf(new Date(Date.now() - (29 - i) * 864e5).toISOString()));
      const per = Object.fromEntries(days.map((d) => [d, 0]));
      const profitPerDay = Object.fromEntries(days.map((d) => [d, 0]));
      for (const x of data.sales) {
        if (x.refunded) continue;
        const d = dayOf(x.at);
        if (d in per) {
          per[d] = round2(per[d] + x.total);
          profitPerDay[d] = round2(profitPerDay[d] + (x.total - computeItemsCost(x.items)));
        }
      }
      const active = data.products.filter((x) => x.active !== false);
      const rs = getRatingStats(data);
      const payload = {
        today: report(t, t),
        month: report(t.slice(0, 8) + '01', t),
        perDay: days.map((d) => ({ day: d, total: per[d], profit: profitPerDay[d] })),
        stockValue: fromMinor(
          active.reduce((a, x) => a + multiplyToMinor(Math.max(0, x.stock), x.cost || 0, PIASTER_SCALE), 0)
        ),
        retailValue: fromMinor(
          active.reduce((a, x) => a + multiplyToMinor(Math.max(0, x.stock), x.price || 0, PIASTER_SCALE), 0)
        ),
        products: active.length,
        missingSkuCount: active.filter((x) => !normalizeSku(x.sku, normDigits)).length,
        low: active
          .filter(low)
          .sort((a, b) => a.stock - b.stock)
          .slice(0, 12),
        out: active.filter((x) => x.stock <= 0).length,
        ratings: { avg: rs.avg, count: rs.count },
        openPoCount: (data.purchaseOrders || []).filter((x) => ['draft', 'sent', 'partial'].includes(x.status)).length,
        activeCoupons: (data.coupons || []).filter((x) => x.active !== false).length,
        newLeadsCount: (data.leads || []).filter((x) => x.status === 'new').length,
      };
      overviewCache = /** @type {any} */ ({ key: cacheKey, value: payload });
      return send(res, 200, payload);
    }

    if (p === '/api/report' && method === 'GET') {
      if (!owner) return ownerOnly();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') || '')
        ? url.searchParams.get('from')
        : today().slice(0, 8) + '01';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : today();
      return send(res, 200, report(from, to));
    }

    if (p === '/api/products.csv' && method === 'GET') {
      if (!owner) return ownerOnly();
      const rows = [['name', 'barcode', 'sku', 'category', 'unit', 'price', 'cost', 'stock', 'min'].join(',')];
      for (const x of data.products.filter((y) => y.active !== false)) {
        rows.push(
          [x.name, x.barcode, x.sku, x.category, x.unit, x.price, x.cost, x.stock, x.minStock].map(csvCell).join(',')
        );
      }
      return send(res, 200, '\uFEFF' + rows.join('\n'), {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="dukkan-products.csv"',
      });
    }

    if (p === '/api/sales.csv' && method === 'GET') {
      if (!owner) return ownerOnly();
      const rows = [
        ['no', 'date', 'items', 'subtotal', 'discount', 'tax', 'total', 'method', 'cashier', 'returned'].join(','),
      ];
      for (const x of data.sales) {
        rows.push(
          [
            x.no,
            x.at,
            x.items.map((i) => `${i.name} x${i.qty}`).join(' | '),
            x.subtotal,
            x.discount,
            x.tax,
            x.total,
            x.method,
            x.by,
            x.refunded ? 'yes' : '',
          ]
            .map(csvCell)
            .join(',')
        );
      }
      return send(res, 200, '\uFEFF' + rows.join('\n'), {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="dukkan-sales.csv"',
      });
    }

    if (p === '/api/reports/summary' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { summary: getProfitSummary(data) });
    }

    if (p === '/api/reports/products' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { products: getProductPerformance(data) });
    }

    if (p === '/api/reports/products.csv' && method === 'GET') {
      if (!owner) return ownerOnly();
      const csv = productPerformanceToCsv(getProductPerformance(data));
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="product-performance.csv"',
      });
      return res.end(csv);
    }

    return false;
  };
}
