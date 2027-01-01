// Reproducible load, HTTP latency (p50/p95), bundle-budget & memory benchmark for Dukkan ERP.
// Usage: BENCH_SALES=50000 BENCH_CUSTOMERS=2000 BENCH_PRODUCTS=500 node scripts/load-benchmark.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { computeRfmSegments, computeCrossSellPairs, getNextBestActions } from '../src/crm-growth.js';
import { summarizeSnapshotTotals, reconcileTotals } from '../src/pg-reconcile.js';
import { createApp } from '../src/app.js';

const SALES_COUNT = Math.max(100, Number(process.env.BENCH_SALES || 20_000));
const CUSTOMERS_COUNT = Math.max(10, Number(process.env.BENCH_CUSTOMERS || 2_000));
const PRODUCTS_COUNT = Math.max(10, Number(process.env.BENCH_PRODUCTS || 300));
const HTTP_SAMPLES = Math.max(10, Number(process.env.BENCH_HTTP_SAMPLES || 40));

function percentile(values, pct) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function buildSyntheticData() {
  const now = Date.now();
  const products = Array.from({ length: PRODUCTS_COUNT }, (_, i) => ({
    id: `p${i}`,
    sku: `SKU-${i}`,
    name: `صنف تجريبي ${i}`,
    price: 20 + (i % 50),
    cost: 12 + (i % 30),
    stock: 100,
    active: true,
  }));
  const parties = Array.from({ length: CUSTOMERS_COUNT }, (_, i) => ({
    id: `c${i}`,
    type: 'customer',
    name: `عميل ${i}`,
    phone: `010${String(10000000 + i).slice(0, 8)}`,
    points: i % 500,
    balance: i % 15 === 0 ? 250 : 0,
    active: true,
  }));
  const sales = Array.from({ length: SALES_COUNT }, (_, i) => {
    const p1 = i % Math.min(PRODUCTS_COUNT, 30);
    const p2 = (p1 + 1 + (i % 3)) % Math.min(PRODUCTS_COUNT, 30);
    const daysAgo = i % 120;
    const gross = 20 + (p1 % 50) + (20 + (p2 % 50));
    const vat = Math.round((gross - gross / 1.14) * 100) / 100;
    return {
      id: `s${i}`,
      no: String(i + 1),
      partyId: `c${i % CUSTOMERS_COUNT}`,
      at: new Date(now - daysAgo * 86_400_000).toISOString(),
      total: Math.round(gross * 100) / 100,
      tax: vat,
      cogs: Math.round(gross * 0.6 * 100) / 100,
      items: [
        { productId: `p${p1}`, name: `صنف ${p1}`, qty: 1, price: 20 + (p1 % 50), cost: 12 },
        { productId: `p${p2}`, name: `صنف ${p2}`, qty: 1, price: 20 + (p2 % 50), cost: 12 },
      ],
    };
  });
  return {
    products,
    parties,
    sales,
    expenses: [],
    deals: [],
    quotes: [],
    batches: [],
    crmTasks: [],
    crmCampaigns: [],
    crmConsents: [],
    crmLoyaltyLedger: [],
    whatsappOptOuts: [],
  };
}

async function benchHttp() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-bench-'));
  const app = createApp({ dataDir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  const measure = async (route) => {
    const times = [];
    for (let i = 0; i < HTTP_SAMPLES; i += 1) {
      const s = performance.now();
      const res = await fetch(`${base}${route}`, { headers: { 'accept-encoding': 'gzip' } });
      await res.arrayBuffer();
      times.push(performance.now() - s);
    }
    return { p50: percentile(times, 50), p95: percentile(times, 95) };
  };
  try {
    return {
      samples: HTTP_SAMPLES,
      indexHtmlMs: await measure('/'),
      publicCatalogMs: await measure('/api/public/catalog'),
      healthLiveMs: await measure('/health/live'),
    };
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

const data = buildSyntheticData();
const memBefore = process.memoryUsage();
const t0 = performance.now();
const rfm = computeRfmSegments(data);
const tRfm = performance.now() - t0;
const t1 = performance.now();
const pairs = computeCrossSellPairs(data, { limit: 10, days: 90 });
const tPairs = performance.now() - t1;
const t2 = performance.now();
const actions = getNextBestActions(data);
const tActions = performance.now() - t2;
const t3 = performance.now();
const localTotals = summarizeSnapshotTotals(data);
const parity = reconcileTotals(localTotals, localTotals);
const tReconcile = performance.now() - t3;
const memAfter = process.memoryUsage();

const httpLatency = await benchHttp();

const manifestPath = path.resolve('dist/public/asset-manifest.json');
const bundleSummary = fs.existsSync(manifestPath)
  ? (() => {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      return {
        scriptCountBefore: m.scriptCountBefore,
        scriptCountAfter: m.scriptCountAfter,
        totalBundleGzipKb: Number((m.totalBundleGzipBytes / 1024).toFixed(1)),
        budgetsOk: m.budgetsOk,
      };
    })()
  : null;

console.log(
  JSON.stringify(
    {
      workload: { sales: SALES_COUNT, customers: CUSTOMERS_COUNT, products: PRODUCTS_COUNT },
      latencyMs: {
        rfmSegmentation: Number(tRfm.toFixed(1)),
        crossSellPairs: Number(tPairs.toFixed(1)),
        nextBestActions: Number(tActions.toFixed(1)),
        reconcileTotals: Number(tReconcile.toFixed(1)),
      },
      httpLatencyMs: httpLatency,
      bundles: bundleSummary,
      outputs: {
        rfmCustomers: rfm.customers.length,
        crossSellPairs: pairs.length,
        nextBestActions: actions.length,
        parityOk: parity.ok,
      },
      memoryMb: {
        heapUsedBefore: Math.round(memBefore.heapUsed / 1048576),
        heapUsedAfter: Math.round(memAfter.heapUsed / 1048576),
        rssAfter: Math.round(memAfter.rss / 1048576),
      },
    },
    null,
    2
  )
);
