// Static public page routing and cached gzip+ETag storefront catalog responder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { send, sendFile, serveStatic, securityHeaders, PUBLIC_DIR, API_CSP } from './http.js';
import { round2 } from './money.js';
import { decorateProductPricing } from './growth-suite.js';
import { getPaymobConfig } from './saas-paymob.js';
import { getCountryProfile } from './country-compliance.js';

const DIST_PUBLIC_DIR = path.resolve(PUBLIC_DIR, '..', 'dist', 'public');

const STATIC_PAGES = {
  '/landing': 'landing.html',
  '/landing/': 'landing.html',
  '/privacy': 'privacy.html',
  '/privacy/': 'privacy.html',
  '/terms': 'terms.html',
  '/terms/': 'terms.html',
  '/refund': 'refund.html',
  '/refund/': 'refund.html',
  '/portal': 'portal.html',
  '/portal/': 'portal.html',
  '/store': 'store.html',
  '/store/': 'store.html',
  '/track': 'track.html',
  '/track/': 'track.html',
  '/receipt': 'receipt.html',
  '/receipt/': 'receipt.html',
  '/loyalty': 'loyalty.html',
  '/loyalty/': 'loyalty.html',
  '/guide': 'guide.html',
  '/guide/': 'guide.html',
  '/handover-kit': 'handover-kit.html',
  '/handover-kit/': 'handover-kit.html',
  '/handover-kit.html': 'handover-kit.html',
  '/inbox': 'inbox.html',
  '/inbox/': 'inbox.html',
  '/': 'index.html',
  '/index.html': 'index.html',
};

function useBundledAssets() {
  return process.env.DUKKAN_SERVE_RAW_ASSETS !== '1';
}

export function resolveFirebaseClientConfig(env = process.env) {
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  const apiKey = String(env.FIREBASE_API_KEY || '').trim();
  const appId = String(env.FIREBASE_APP_ID || '').trim();
  if (!projectId || !apiKey || !appId) return null;
  return {
    projectId,
    appId,
    apiKey,
    authDomain: String(env.FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`).trim(),
    firestoreDatabaseId: String(env.FIREBASE_DATABASE_ID || '(default)').trim(),
    storageBucket: String(env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`).trim(),
    messagingSenderId: String(env.FIREBASE_MESSAGING_SENDER_ID || '').trim(),
    measurementId: String(env.FIREBASE_MEASUREMENT_ID || '').trim(),
    oAuthClientId: String(env.FIREBASE_OAUTH_CLIENT_ID || '').trim(),
    recaptchaSiteKey: String(env.FIREBASE_RECAPTCHA_SITE_KEY || '').trim(),
  };
}

export function resolvePublicHtmlPath(file, basePubDir = PUBLIC_DIR) {
  if (useBundledAssets()) {
    const distDir = path.resolve(basePubDir, '..', 'dist', 'public');
    const bundled = path.resolve(distDir, file);
    if (bundled.startsWith(distDir + path.sep) && fs.existsSync(bundled)) {
      return bundled;
    }
  }
  return path.resolve(basePubDir, file);
}

export function tryServePublicStatic(res, p) {
  if (p === '/sw.js' && useBundledAssets()) {
    const bundledSw = path.resolve(DIST_PUBLIC_DIR, 'sw.js');
    if (fs.existsSync(bundledSw)) {
      sendFile(res, bundledSw, { 'cache-control': 'no-cache' });
      return true;
    }
  }
  if (STATIC_PAGES[p]) {
    const file = STATIC_PAGES[p];
    const target = resolvePublicHtmlPath(file);
    sendFile(res, target, { 'cache-control': 'no-cache' });
    return true;
  }
  if (p === '/robots.txt' || p === '/sitemap.xml') {
    serveStatic(res, p.slice(1));
    return true;
  }
  if (p === '/asset-manifest.json') {
    const manifestPath = path.resolve(DIST_PUBLIC_DIR, 'asset-manifest.json');
    if (fs.existsSync(manifestPath)) {
      sendFile(res, manifestPath, { 'cache-control': 'no-cache' });
      return true;
    }
    return false;
  }
  if (p.startsWith('/dist-assets/')) {
    const rel = p.slice('/dist-assets/'.length).replace(/^[/\\]+/, '');
    if (!rel || !/^[\w./-]+\.(js|css)$/.test(rel)) return false;
    const full = path.resolve(DIST_PUBLIC_DIR, rel);
    if (!full.startsWith(DIST_PUBLIC_DIR + path.sep)) return false;
    if (!fs.existsSync(full)) return false;
    sendFile(res, full, { 'cache-control': 'public, max-age=31536000, immutable' });
    return true;
  }
  if (p === '/firebase-applet-config.json') {
    const envConfig = resolveFirebaseClientConfig(process.env);
    if (envConfig) {
      send(res, 200, envConfig, { 'cache-control': 'no-cache' });
      return true;
    }
    sendFile(res, path.resolve(PUBLIC_DIR, '..', 'firebase-applet-config.json'));
    return true;
  }
  if (/^\/[\w.-]+\.(js|css|svg|png|jpg|jpeg|webp|ico|json|webmanifest)$/.test(p)) {
    serveStatic(res, p.slice(1));
    return true;
  }
  if (/^\/fonts\/[\w.-]+\.woff2$/.test(p)) {
    serveStatic(res, p.slice(1), { 'cache-control': 'public, max-age=31536000, immutable' });
    return true;
  }
  if (/^\/icons\/[\w.-]+\.(png|svg)$/.test(p)) {
    serveStatic(res, p.slice(1));
    return true;
  }
  if (/^\/images\/[\w.-]+\.(png|jpg|jpeg|webp|svg)$/.test(p)) {
    serveStatic(res, p.slice(1));
    return true;
  }
  return false;
}

export function createPublicCatalogHandler({ data, env, catalogIndex }) {
  /** @type {{ key: string, etag: string, raw: Buffer, gz: Buffer | null } | null} */
  let cache = null;
  return function handlePublicCatalog(req, res, method) {
    const paymobEnabled = getPaymobConfig(env).configured;
    const showStock = Boolean(data.settings.storefrontShowStock);
    const allowNegative = Boolean(data.settings.allowNegative);
    const cp = getCountryProfile(data.settings.country, env);
    const ver = showStock ? catalogIndex.getVersion() : catalogIndex.getCatalogVersion();
    const cacheKey = `${ver}:${paymobEnabled ? 1 : 0}:${showStock ? 1 : 0}:${allowNegative ? 1 : 0}:${cp.code}`;
    if (!cache || cache.key !== cacheKey) {
      const phone = String(data.settings.whatsappNumber || data.settings.phone || '').replace(/[^0-9]/g, '');
      const products =
        data.settings.storefrontEnabled === false
          ? []
          : data.products
              .filter((x) => x.active !== false && x.public !== false)
              .map((x) => ({
                id: x.id,
                name: x.name,
                sku: x.sku,
                category: x.category,
                unit: x.unit,
                ...decorateProductPricing(x),
                stock: showStock ? x.stock : undefined,
                description: x.description || '',
                imageUrl: x.imageUrl || '',
              }));
      const deliveryZones = (data.deliveryZones || [])
        .filter((z) => z.active !== false)
        .map((z) => ({
          id: z.id,
          name: z.name,
          fee: round2(z.fee),
          etaMinutes: Number(z.etaMinutes) || 45,
          freeOver: round2(z.freeOver || 0),
        }));
      const payload = {
        businessName: data.settings.businessName || 'متجري',
        brandLogo: data.settings.brandLogo || '',
        brandColor: /^#[0-9a-fA-F]{6}$/.test(data.settings.brandColor || '') ? data.settings.brandColor : '#059669',
        title: data.settings.storefrontTitle || 'منتجاتنا',
        description: data.settings.storefrontDescription || 'تصفح المنتجات واطلب مباشرة بضغطة واحدة',
        currency: data.settings.currency || cp.currencyLabelAr || 'جنيه',
        country: cp.code,
        dialCode: cp.dialCode,
        allowNegative,
        deliveryFee: data.settings.deliveryFee || 0,
        deliveryZones,
        paymentHint: String(data.settings.receiptTemplate?.paymentHint || ''),
        paymobEnabled,
        phone,
        products,
      };
      const raw = Buffer.from(JSON.stringify(payload), 'utf8');
      const gz = raw.length >= 1024 ? zlib.gzipSync(raw, { level: 1 }) : null;
      const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
      cache = { key: cacheKey, etag: `W/"${hash}"`, raw, gz };
    }
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      ...securityHeaders(req, env),
      'cache-control': 'no-cache',
      'content-security-policy': API_CSP,
      etag: cache.etag,
      vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === cache.etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const useGz = Boolean(cache.gz && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')));
    const buf = useGz && cache.gz ? cache.gz : cache.raw;
    if (useGz && cache.gz) headers['content-encoding'] = 'gzip';
    headers['content-length'] = String(buf.length);
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : buf);
  };
}
