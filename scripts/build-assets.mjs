// Production asset minifier, script/CSS bundler & content-hash manifest generator powered by esbuild.
// Leaves public/ intact for dev/desktop/mobile compatibility and emits optimized artifacts to dist/public/,
// including bundled index.html, all standalone HTML pages, and a synced Service Worker precache list.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const OUT_DIR = path.join(ROOT, 'dist', 'public');
const BUNDLES_DIR = path.join(OUT_DIR, 'bundles');

// Ordered script groups matching public/index.html execution order exactly.
const CLASSIC_BUNDLES = [
  {
    name: 'core',
    files: ['i18n.js', 'i18n-pages.js', 'safe-html.js', 'app.js', 'pos-ui.js', 'core-pages.js'],
    maxGzipBytes: 90 * 1024,
  },
  {
    name: 'ops',
    files: [
      'pages-ops.js',
      'pages-saas.js',
      'pages.js',
      'pages-owner.js',
      'pages-fin.js',
      'pages-sys.js',
      'pages-crm.js',
      'pages-crm-growth.js',
      'pages-orders.js',
      'shortcuts.js',
    ],
    maxGzipBytes: 120 * 1024,
  },
  {
    name: 'suite',
    files: [
      'pages-ai.js',
      'pages-restaurant.js',
      'pages-commerce.js',
      'pages-commerce-cloud.js',
      'pages-launch.js',
      'onboarding-wizard.js',
      'pages-enterprise-ops.js',
      'pages-enterprise.js',
      'pages-command.js',
      'pages-growth.js',
      'pages-growth-ops.js',
      'rep-bluetooth.js',
      'osm-map.js',
      'rep-native.js',
      'pages-reps-tabs.js',
      'pages-reps.js',
      'pages-rep-app-views.js',
      'pages-rep-app.js',
    ],
    maxGzipBytes: 180 * 1024,
  },
  {
    name: 'runtime',
    files: ['sync-client.js', 'ux.js'],
    maxGzipBytes: 40 * 1024,
  },
];

const STATIC_SHELL_EXTRAS = [
  '/',
  '/index.html',
  '/fonts.css',
  '/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2',
  '/fonts/ibm-plex-sans-arabic-arabic-700-normal.woff2',
  '/sw-register.js',
  '/favicon.svg',
  '/brand-logo.svg',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/icon-180.png',
];

function sha256Short(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
}

function collectFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, base));
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).replaceAll(path.sep, '/');
      if (/\.(js|css)$/.test(rel)) out.push({ full, rel });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function flattenCssImports(relFile, seen = new Set()) {
  if (seen.has(relFile)) return '';
  seen.add(relFile);
  const full = path.join(PUBLIC_DIR, relFile);
  const src = fs.readFileSync(full, 'utf8');
  return src.replace(/@import\s+url\(['"]?([^'")]+)['"]?\)\s*;/g, (_match, rawTarget) => {
    const cleanTarget = String(rawTarget)
      .split('?')[0]
      .replace(/^[/\\]+/, '')
      .replace(/^\.\//, '');
    if (!cleanTarget || /^https?:/i.test(cleanTarget)) return _match;
    const targetFull = path.join(PUBLIC_DIR, cleanTarget);
    if (!fs.existsSync(targetFull)) throw new Error(`Missing CSS @import target: public/${cleanTarget}`);
    return `/* @import ${cleanTarget} */\n${flattenCssImports(cleanTarget, seen)}`;
  });
}

async function emitBundle(name, ext, combined, maxGzipBytes) {
  const isCss = ext === '.css';
  const result = await esbuild.transform(combined, {
    loader: isCss ? 'css' : 'js',
    minify: true,
    charset: 'utf8',
    target: isCss ? 'es2020' : 'es2022',
    legalComments: 'none',
  });
  const outBuf = Buffer.from(result.code, 'utf8');
  const gzBuf = zlib.gzipSync(outBuf, { level: 9 });
  const hash = sha256Short(outBuf);
  const rel = `bundles/${name}.${hash}${ext}`;
  const dest = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, outBuf);
  return {
    name,
    url: `/dist-assets/${rel}`,
    rel,
    hash,
    rawBytes: Buffer.byteLength(combined, 'utf8'),
    minBytes: outBuf.byteLength,
    gzipBytes: gzBuf.byteLength,
    maxGzipBytes,
    withinBudget: gzBuf.byteLength <= maxGzipBytes,
  };
}

function buildBundledIndexHtml(rawHtml, { saasBootUrl, styleUrl, bundles, cloudSyncUrl }) {
  const scriptTags = [
    ...bundles.filter((b) => b.name !== 'runtime').map((b) => `<script src="${b.url}"></script>`),
    `<script type="module" src="${cloudSyncUrl}"></script>`,
    ...bundles.filter((b) => b.name === 'runtime').map((b) => `<script src="${b.url}"></script>`),
    '<script src="sw-register.js"></script>',
  ].join('');

  let html = rawHtml;
  html = html.replace(
    /<link rel="stylesheet" href="style\.css(?:\?v=[^"]*)?">/,
    `<link rel="stylesheet" href="${styleUrl}">`
  );
  html = html.replace(
    /<script src="\/saas-boot\.js(?:\?v=[^"]*)?"><\/script>/,
    `<script src="${saasBootUrl}"></script>`
  );
  const bodyScriptRe =
    /<script src="i18n\.js(?:\?v=[^"]*)?"><\/script>[\s\S]*?<script src="sw-register\.js"><\/script>/;
  if (!bodyScriptRe.test(html)) {
    throw new Error('Could not locate app script block in public/index.html');
  }
  html = html.replace(bodyScriptRe, scriptTags);
  return html;
}

function rewriteStandaloneHtml(rawHtml, assetUrlMap) {
  const resolveRef = (rawRef) => {
    const clean = String(rawRef || '').trim();
    if (!clean || /^https?:\/\//i.test(clean) || clean.startsWith('//')) return null;
    const pathOnly = clean.split('?')[0];
    if (pathOnly === '/fonts.css' || pathOnly === 'fonts.css') return null;
    if (pathOnly === '/sw-register.js' || pathOnly === 'sw-register.js') return null;
    const normalized = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
    return assetUrlMap[normalized] || null;
  };

  let out = rawHtml.replace(/(<link\b[^>]*\bhref=")([^"]+\.css(?:\?[^"]*)?)(")/gi, (match, prefix, href, suffix) => {
    const next = resolveRef(href);
    return next ? `${prefix}${next}${suffix}` : match;
  });
  out = out.replace(/(<script\b[^>]*\bsrc=")([^"]+\.js(?:\?[^"]*)?)(")/gi, (match, prefix, src, suffix) => {
    const next = resolveRef(src);
    return next ? `${prefix}${next}${suffix}` : match;
  });
  return out;
}

function buildBundledSwJs(rawSw, pkgVersion, buildHash, shellUrls) {
  const cacheName = `dukkan-shell-v${pkgVersion}-${buildHash}`;
  const shellLiteral = `const APP_SHELL = [\n${shellUrls.map((u) => `  '${u}'`).join(',\n')}\n];`;
  let out = rawSw.replace(/const CACHE_NAME = '[^']+';/, `const CACHE_NAME = '${cacheName}';`);
  const shellRe = /const APP_SHELL = \[[\s\S]*?\];/;
  if (!shellRe.test(out)) {
    throw new Error('Could not locate APP_SHELL in public/sw.js');
  }
  out = out.replace(shellRe, shellLiteral);
  return { code: out, cacheName };
}

async function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(BUNDLES_DIR, { recursive: true });

  const files = collectFiles(PUBLIC_DIR);
  const manifest = {};
  const assetUrlMap = {};
  let rawBytes = 0;
  let minBytes = 0;
  const globalHash = crypto.createHash('sha256');

  for (const f of files) {
    const src = fs.readFileSync(f.full);
    rawBytes += src.byteLength;
    const isCss = f.rel.endsWith('.css');
    const result = await esbuild.transform(src.toString('utf8'), {
      loader: isCss ? 'css' : 'js',
      minify: true,
      charset: 'utf8',
      target: isCss ? 'es2020' : 'es2022',
      legalComments: 'none',
    });
    const outBuf = Buffer.from(result.code, 'utf8');
    minBytes += outBuf.byteLength;
    const hash = sha256Short(outBuf);
    globalHash.update(f.rel);
    globalHash.update(hash);
    const ext = path.extname(f.rel);
    const stem = f.rel.slice(0, -ext.length);
    const hashedRel = `${stem}.${hash}${ext}`;
    const dest = path.join(OUT_DIR, hashedRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, outBuf);
    const distUrl = `/dist-assets/${hashedRel}`;
    manifest[`/${f.rel}`] = {
      file: `/${hashedRel}`,
      distUrl,
      hash,
      rawBytes: src.byteLength,
      minBytes: outBuf.byteLength,
    };
    assetUrlMap[`/${f.rel}`] = distUrl;
  }

  // Emit ordered classic JS bundles.
  const bundles = [];
  for (const group of CLASSIC_BUNDLES) {
    const parts = group.files.map((rel) => {
      const full = path.join(PUBLIC_DIR, rel);
      if (!fs.existsSync(full)) throw new Error(`Missing bundle source file: public/${rel}`);
      return `/* ${rel} */\n${fs.readFileSync(full, 'utf8')}`;
    });
    const combined = parts.join('\n;\n');
    const bundleInfo = await emitBundle(group.name, '.js', combined, group.maxGzipBytes);
    bundleInfo.files = group.files;
    bundles.push(bundleInfo);
    globalHash.update(bundleInfo.rel);
  }

  // Emit flattened CSS bundles for main app and standalone public/landing pages.
  const styleBundle = await emitBundle('app', '.css', flattenCssImports('style.css'), 30 * 1024);
  styleBundle.files = ['style.css'];
  assetUrlMap['/style.css'] = styleBundle.url;
  globalHash.update(styleBundle.rel);

  const landingCssBundle = await emitBundle('landing', '.css', flattenCssImports('landing.css'), 25 * 1024);
  landingCssBundle.files = ['landing.css', 'landing-base.css', 'landing-interactive.css'];
  assetUrlMap['/landing.css'] = landingCssBundle.url;
  globalHash.update(landingCssBundle.rel);

  const publicPagesCssBundle = await emitBundle(
    'public-pages',
    '.css',
    flattenCssImports('public-pages.css'),
    25 * 1024
  );
  publicPagesCssBundle.files = ['public-pages.css', 'public-store.css', 'public-views.css'];
  assetUrlMap['/public-pages.css'] = publicPagesCssBundle.url;
  globalHash.update(publicPagesCssBundle.rel);

  const saasBootUrl = manifest['/saas-boot.js']?.distUrl;
  const cloudSyncUrl = manifest['/cloud-sync.js']?.distUrl;
  if (!saasBootUrl || !cloudSyncUrl) {
    throw new Error('Expected saas-boot.js and cloud-sync.js in manifest');
  }

  const buildHash = globalHash.digest('hex').slice(0, 12);
  const rawHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const bundledHtml = buildBundledIndexHtml(rawHtml, {
    saasBootUrl,
    styleUrl: styleBundle.url,
    bundles,
    cloudSyncUrl,
  });
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), bundledHtml, 'utf8');

  // Rewrite all standalone HTML pages to reference minified content-hashed /dist-assets/ files.
  const standalonePages = [];
  const htmlFiles = fs
    .readdirSync(PUBLIC_DIR)
    .filter((f) => f.endsWith('.html') && f !== 'index.html')
    .sort();
  for (const htmlFile of htmlFiles) {
    const rawPage = fs.readFileSync(path.join(PUBLIC_DIR, htmlFile), 'utf8');
    const rewritten = rewriteStandaloneHtml(rawPage, assetUrlMap);
    fs.writeFileSync(path.join(OUT_DIR, htmlFile), rewritten, 'utf8');
    standalonePages.push(htmlFile);
  }

  const rawSw = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
  const shellUrls = [...STATIC_SHELL_EXTRAS, styleBundle.url, saasBootUrl, ...bundles.map((b) => b.url)];
  const { code: bundledSw, cacheName } = buildBundledSwJs(rawSw, pkg.version, buildHash, shellUrls);
  fs.writeFileSync(path.join(OUT_DIR, 'sw.js'), bundledSw, 'utf8');

  const allBundles = [...bundles, styleBundle, landingCssBundle, publicPagesCssBundle];
  const budgetViolations = allBundles.filter((b) => !b.withinBudget);
  const scriptCountBefore = (rawHtml.match(/<script\b/g) || []).length;
  const scriptCountAfter = (bundledHtml.match(/<script\b/g) || []).length;
  const totalBundleGzip = [...bundles, styleBundle].reduce((s, b) => s + b.gzipBytes, 0);

  fs.writeFileSync(
    path.join(OUT_DIR, 'asset-manifest.json'),
    JSON.stringify(
      {
        version: pkg.version,
        buildHash,
        swCacheName: cacheName,
        generatedAt: new Date().toISOString(),
        fileCount: files.length,
        standalonePages,
        rawBytes,
        minBytes,
        scriptCountBefore,
        scriptCountAfter,
        totalBundleGzipBytes: totalBundleGzip,
        bundles: allBundles,
        budgetsOk: budgetViolations.length === 0,
        assets: manifest,
      },
      null,
      2
    ),
    'utf8'
  );

  const savedPct = rawBytes > 0 ? Math.round((1 - minBytes / rawBytes) * 100) : 0;
  console.log(
    `[build-assets] v${pkg.version} ${files.length} assets minified (${(rawBytes / 1024).toFixed(1)} KB -> ${(minBytes / 1024).toFixed(1)} KB, -${savedPct}%, hash=${buildHash})`
  );
  console.log(
    `[build-assets] index.html bundled: ${scriptCountBefore} -> ${scriptCountAfter} scripts (${(totalBundleGzip / 1024).toFixed(1)} KB gzipped), +${standalonePages.length} standalone pages rewritten, sw cache=${cacheName}`
  );
  for (const v of budgetViolations) {
    console.warn(
      `[build-assets] budget warning: ${v.name} gzipped ${(v.gzipBytes / 1024).toFixed(1)} KB exceeds ${(v.maxGzipBytes / 1024).toFixed(1)} KB`
    );
  }
}

main().catch((err) => {
  console.error('[build-assets] failed:', err);
  process.exit(1);
});
