/* دكان — معالج الإعداد الأولي التفاعلي (5 خطوات) + استوديو طباعة ملصقات الباركود والرفوف */
(function () {
  'use strict';
  const DK = window.DK;
  if (!DK) return;
  const { api, $, $$, esc, toast, dialog } = DK;
  const H = window.safeHtml;
  const R = window.rawHtml;
  const setHtml = window.DK_SAFE.setHtml;
  const P = (window.DKP = window.DKP || {});
  const I18N = () => window.DK_I18N;
  const isEn = () => (I18N() ? I18N().getLang() === 'en' : document.documentElement.lang === 'en');
  const L = (ar, en) => (isEn() ? en : ar);
  const DONE_KEY = 'dk_onboarding_done';

  function parseScaleSample(code) {
    const raw = String(code || '').replace(/\D/g, '');
    if (raw.length !== 13 || !/^(20|21|22|23|24|25|26|27|28|29)/.test(raw)) return null;
    const prefix = raw.slice(0, 2);
    const plu = raw.slice(2, 7);
    const val = Number(raw.slice(7, 12));
    return { prefix, plu, rawValue: val, kg: (val / 1000).toFixed(3), price: (val / 100).toFixed(2) };
  }

  // ------------------------------------------------------------------ Barcode & Shelf-Tag Label Studio
  P.openLabelStudio = function (preselectProductId = '') {
    const products = Array.isArray(DK.catalog) ? DK.catalog.filter((p) => p && (p.barcode || p.sku)) : [];
    const curName = (DK.B && DK.B.currency) || (isEn() ? 'EGP' : 'ج.م');
    const bizName = (DK.B && DK.B.businessName) || 'Dukkan';

    const d = dialog(`<div class="stack" id="lblStudio" style="max-width:680px;gap:12px">
      <div class="row">
        <h2 style="margin:0">${L('استوديو ملصقات الباركود والرفوف', 'Barcode & Shelf-Tag Label Studio')}</h2>
        <span class="spacer"></span>
        <button class="btn xs" type="button" data-close>✕</button>
      </div>
      <div class="grid2" style="gap:10px">
        <label class="field">${L('اختر الصنف', 'Select product')}
          <select id="lsProd">
            ${products.length
              ? products.map((p) => `<option value="${esc(p.id)}" ${p.id === preselectProductId ? 'selected' : ''}>${esc(p.name)} — ${esc(p.barcode || p.sku)}</option>`).join('')
              : `<option value="">${L('لا توجد أصناف بباركود بعد (معاينة تجريبية)', 'No barcoded products yet (sample preview)')}</option>`}
          </select>
        </label>
        <label class="field">${L('مقاس الملصق', 'Label preset')}
          <select id="lsPreset">
            <option value="52x30">52 × 30 mm (${L('قياسي للمنتجات', 'Standard product')})</option>
            <option value="40x25">40 × 25 mm (${L('صغير / صيدلية وعطارة', 'Compact / pharmacy')})</option>
            <option value="58shelf">58 mm (${L('بطاقة رف / سعر كبير', 'Shelf price strip')})</option>
          </select>
        </label>
      </div>
      <div class="grid3" style="gap:10px">
        <label class="field">${L('عدد النسخ', 'Copies')}<input id="lsCopies" type="number" min="1" max="120" value="6"></label>
        <label class="field">${L('سعر مخصص (اختياري)', 'Custom price (optional)')}<input id="lsPrice" type="number" min="0" step="any" placeholder="${L('تلقائي من الصنف', 'From product')}"></label>
        <label class="field">${L('تاريخ صلاحية (اختياري)', 'Expiry date (optional)')}<input id="lsExp" type="date"></label>
      </div>
      <div class="row" style="flex-wrap:wrap;gap:14px">
        <label class="row small" style="gap:6px;cursor:pointer"><input type="checkbox" id="lsShowBiz" checked><span>${L('اسم المتجر', 'Store name')}</span></label>
        <label class="row small" style="gap:6px;cursor:pointer"><input type="checkbox" id="lsShowPrice" checked><span>${L('السعر', 'Price')}</span></label>
        <label class="row small" style="gap:6px;cursor:pointer"><input type="checkbox" id="lsShowSku"><span>${L('كود SKU', 'SKU code')}</span></label>
      </div>
      <div class="card" style="background:var(--bg);padding:14px;display:grid;place-items:center;min-height:130px" id="lsPreviewWrap"></div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn primary" type="button" id="lsPrint">${L('طباعة الملصقات الآن', 'Print labels now')}</button>
        <button class="btn" type="button" data-close>${L('إغلاق', 'Close')}</button>
      </div>
    </div>`);

    function buildLabelHtml(p, opts) {
      const code = String((p && (p.barcode || p.sku)) || '6221000012345').replace(/[^A-Za-z0-9\-]/g, '').slice(0, 24) || '100001';
      const name = p ? p.name : L('صنف تجريبي', 'Sample Product');
      const priceVal = opts.price !== '' ? Number(opts.price) : Number(p ? p.price : 45);
      const isShelf = opts.preset === '58shelf';
      const width = opts.preset === '40x25' ? '40mm' : opts.preset === '58shelf' ? '58mm' : '52mm';
      const height = opts.preset === '40x25' ? '25mm' : opts.preset === '58shelf' ? '30mm' : '30mm';
      const svgUrl = `/api/barcode.svg?code=${encodeURIComponent(code)}`;
      return `<div class="lbl" style="width:${width};min-height:${height};box-sizing:border-box;border:1px dashed #94a3b8;padding:2mm;background:#fff;color:#0f172a;text-align:center;font-family:'IBM Plex Sans Arabic',sans-serif;page-break-inside:avoid">
        ${opts.showBiz ? `<div style="font-size:9px;font-weight:600;color:#475569;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${esc(bizName)}</div>` : ''}
        <div style="font-size:${isShelf ? '12px' : '10.5px'};font-weight:700;margin:1mm 0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${esc(name)}</div>
        ${opts.showPrice ? `<div style="font-size:${isShelf ? '16px' : '12px'};font-weight:800;font-variant-numeric:tabular-nums;margin-bottom:1mm">${Number.isFinite(priceVal) ? priceVal.toFixed(2) : '0.00'} <span style="font-size:9px;font-weight:600">${esc(curName)}</span></div>` : ''}
        <img src="${svgUrl}" alt="${esc(code)}" style="width:100%;height:${isShelf ? '10mm' : '11mm'};object-fit:contain;display:block">
        <div style="font-size:8.5px;letter-spacing:.6px;font-variant-numeric:tabular-nums;direction:ltr">${esc(code)}${opts.showSku && p && p.sku ? ` · ${esc(p.sku)}` : ''}${opts.exp ? ` · EXP ${esc(opts.exp)}` : ''}</div>
      </div>`;
    }

    function readOpts() {
      const pid = $('#lsProd', d).value;
      const prod = products.find((x) => x.id === pid) || null;
      return {
        prod,
        preset: $('#lsPreset', d).value,
        copies: Math.min(120, Math.max(1, Number($('#lsCopies', d).value) || 1)),
        price: $('#lsPrice', d).value.trim(),
        exp: $('#lsExp', d).value.trim(),
        showBiz: $('#lsShowBiz', d).checked,
        showPrice: $('#lsShowPrice', d).checked,
        showSku: $('#lsShowSku', d).checked,
      };
    }

    function refresh() {
      const opts = readOpts();
      setHtml($('#lsPreviewWrap', d), R(buildLabelHtml(opts.prod, opts)));
    }

    ['#lsProd', '#lsPreset', '#lsPrice', '#lsExp', '#lsShowBiz', '#lsShowPrice', '#lsShowSku'].forEach((sel) => {
      const el = $(sel, d);
      if (el) el.addEventListener('input', refresh);
      if (el) el.addEventListener('change', refresh);
    });
    refresh();

    $('#lsPrint', d).onclick = () => {
      const opts = readOpts();
      const card = buildLabelHtml(opts.prod, opts);
      const grid = `<div class="labels" style="display:flex;flex-wrap:wrap;gap:3mm;justify-content:flex-start">${Array(opts.copies).fill(card).join('')}</div>`;
      const printEl = document.getElementById('print');
      if (printEl && P.util && typeof P.util.printHtml === 'function') {
        P.util.printHtml(grid, 'a4');
      } else if (printEl) {
        printEl.className = 'a4';
        setHtml(printEl, R(grid));
        window.print();
      }
    };
  };

  const COUNTRY_PRESETS = {
    EG: { label: 'مصر (Egypt)', currency: 'ج.م', taxRate: 14, timezone: 'Africa/Cairo', phoneEx: '2010xxxxxxxx', taxHint: 'ETA' },
    SA: { label: 'السعودية (Saudi Arabia)', currency: 'ر.س', taxRate: 15, timezone: 'Asia/Riyadh', phoneEx: '9665xxxxxxxx', taxHint: 'ZATCA' },
    AE: { label: 'الإمارات (UAE)', currency: 'د.إ', taxRate: 5, timezone: 'Asia/Dubai', phoneEx: '9715xxxxxxxx', taxHint: 'FTA' },
    KW: { label: 'الكويت (Kuwait)', currency: 'د.ك', taxRate: 0, timezone: 'Asia/Kuwait', phoneEx: '965xxxxxxxx', taxHint: 'GCC' },
    QA: { label: 'قطر (Qatar)', currency: 'ر.ق', taxRate: 0, timezone: 'Asia/Qatar', phoneEx: '974xxxxxxxx', taxHint: 'GCC' },
    BH: { label: 'البحرين (Bahrain)', currency: 'د.ب', taxRate: 10, timezone: 'Asia/Bahrain', phoneEx: '973xxxxxxxx', taxHint: 'GCC' },
    OM: { label: 'عُمان (Oman)', currency: 'ر.ع', taxRate: 5, timezone: 'Asia/Muscat', phoneEx: '968xxxxxxxx', taxHint: 'GCC' },
  };

  async function refreshBasics() {
    try { DK.B = await api('/api/basics'); } catch { /* ignore */ }
  }

  // ------------------------------------------------------------------ 5-Step Merchant Onboarding Wizard
  P.openOnboardingWizard = function (startStep = 0) {
    const b = DK.B || {};
    let step = Math.min(4, Math.max(0, startStep));
    const initCountry = COUNTRY_PRESETS[b.country] ? b.country : 'EG';
    const state = {
      country: initCountry,
      businessName: b.businessName || '',
      phone: b.phone || '',
      address: b.address || '',
      businessType: b.businessType || 'general',
      brandColor: b.brandColor || '#059669',
      currency: b.currency || COUNTRY_PRESETS[initCountry].currency,
      taxRate: b.taxRate != null ? Number(b.taxRate) : COUNTRY_PRESETS[initCountry].taxRate,
      timezone: b.timezone || COUNTRY_PRESETS[initCountry].timezone,
      taxIncluded: b.taxIncluded !== false,
      warehouseName: L('المخزن الرئيسي', 'Main Warehouse'),
      sampleProductName: '',
      sampleProductPrice: '',
      sampleProductStock: '10',
    };

    const titles = [
      L('1. بيانات المتجر والهوية', '1. Business Profile & Brand'),
      L('2. العملة والضريبة والمخزن', '2. Currency, Tax & Warehouse'),
      L('3. تجهيز الأصناف والكتالوج', '3. Catalog Quick-Start'),
      L('4. اختبار الطابعة والميزان', '4. Hardware & Labels'),
      L('5. معاينة المتجر والانطلاق', '5. Storefront & Launch'),
    ];

    const d = dialog(`<div class="stack" id="onbWiz" style="max-width:640px;gap:14px">
      <div class="row">
        <div class="grow">
          <h2 style="margin:0">${L('معالج الإعداد السريع للمتجر', 'Store Quick Setup Wizard')}</h2>
          <p class="small muted" style="margin:2px 0 0" id="onbSub"></p>
        </div>
        <button class="btn xs" type="button" id="onbSkip">${L('تخطي الآن', 'Skip for now')}</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px" id="onbBar"></div>
      <div id="onbBody" class="stack" style="gap:10px;min-height:190px"></div>
      <div class="err" id="onbErr"></div>
      <div class="row" style="gap:8px">
        <button class="btn" type="button" id="onbPrev">${L('السابق', 'Back')}</button>
        <span class="spacer"></span>
        <button class="btn primary" type="button" id="onbNext">${L('حفظ ومتابعة', 'Save & Continue')}</button>
      </div>
    </div>`);

    function renderBar() {
      $('#onbSub', d).textContent = `${titles[step]} (${step + 1}/5)`;
      setHtml(
        $('#onbBar', d),
        H`${titles.map((_, idx) => H`<div style="height:6px;border-radius:999px;background:${idx <= step ? 'var(--accent,#059669)' : 'var(--line,#e2e8f0)'};transition:background .2s"></div>`)}`
      );
      $('#onbPrev', d).style.visibility = step === 0 ? 'hidden' : 'visible';
      $('#onbNext', d).textContent = step === 4 ? L('إنهاء الإعداد وبدء البيع', 'Finish & Start Selling') : L('حفظ ومتابعة', 'Save & Continue');
    }

    function renderStep() {
      renderBar();
      $('#onbErr', d).textContent = '';
      const body = $('#onbBody', d);

      if (step === 0) {
        setHtml(body, H`
          <label class="field">${L('اسم المتجر أو النشاط', 'Store / Business name')}<input id="wName" maxlength="100" required value="${state.businessName}" placeholder="${L('مثال: ماركت النور', 'e.g. Noor Market')}"></label>
          <div class="grid2" style="gap:10px">
            <label class="field">${L('رقم الهاتف / واتساب', 'Phone / WhatsApp')}<input id="wPhone" maxlength="30" class="ltr" value="${state.phone}" placeholder="${(COUNTRY_PRESETS[state.country] || COUNTRY_PRESETS.EG).phoneEx}"></label>
            <label class="field">${L('نوع النشاط', 'Business type')}
              <select id="wType">
                <option value="general" ${R(state.businessType === 'general' ? 'selected' : '')}>${L('عام / تجزئة', 'General retail')}</option>
                <option value="supermarket" ${R(state.businessType === 'supermarket' ? 'selected' : '')}>${L('سوبر ماركت وبقالة', 'Supermarket & grocery')}</option>
                <option value="pharmacy" ${R(state.businessType === 'pharmacy' ? 'selected' : '')}>${L('صيدلية', 'Pharmacy')}</option>
                <option value="clothing" ${R(state.businessType === 'clothing' ? 'selected' : '')}>${L('ملابس وأحذية', 'Clothing & apparel')}</option>
                <option value="electronics" ${R(state.businessType === 'electronics' ? 'selected' : '')}>${L('إلكترونيات وموبايلات', 'Electronics')}</option>
                <option value="restaurant" ${R(state.businessType === 'restaurant' ? 'selected' : '')}>${L('مطعم / كافيه', 'Restaurant / cafe')}</option>
              </select>
            </label>
          </div>
          <div class="grid2" style="gap:10px">
            <label class="field">${L('العنوان', 'Address')}<input id="wAddr" maxlength="200" value="${state.address}" placeholder="${L('المدينة، الشارع', 'City, street')}"></label>
            <label class="field">${L('لون الهوية', 'Brand color')}<input id="wColor" type="color" value="${(window.safeColor || ((c) => c))(state.brandColor, '#059669')}" style="height:40px;padding:4px"></label>
          </div>`);
      } else if (step === 1) {
        setHtml(body, H`
          <label class="field">${L('الدولة / السوق (يضبط العملة والضريبة والمنطقة الزمنية تلقائيًا)', 'Country / Market (auto-fills currency, VAT & timezone)')}
            <select id="wCountry">
              ${Object.entries(COUNTRY_PRESETS).map(([code, p]) => H`<option value="${code}" ${R(state.country === code ? 'selected' : '')}>${p.label} — ${p.currency} · VAT ${p.taxRate}%</option>`)}
            </select>
          </label>
          <div class="grid3" style="gap:10px">
            <label class="field">${L('العملة', 'Currency')}<input id="wCur" maxlength="16" value="${state.currency}" placeholder="ج.م / ر.س / د.إ"></label>
            <label class="field">${L('ضريبة القيمة المضافة %', 'VAT rate %')}<input id="wTax" type="number" min="0" max="50" step="0.5" value="${state.taxRate}"></label>
            <label class="field">${L('المنطقة الزمنية', 'Timezone')}<input id="wTz" class="ltr" maxlength="60" value="${state.timezone}"></label>
          </div>
          <label class="row small" style="gap:8px;cursor:pointer">
            <input type="checkbox" id="wTaxInc" ${R(state.taxIncluded ? 'checked' : '')}>
            <span>${L('الأسعار المعروضة تشمل الضريبة', 'Listed prices include tax')}</span>
          </label>
          <label class="field">${L('اسم المخزن / الفرع الرئيسي', 'Main warehouse / branch name')}<input id="wWh" maxlength="80" value="${state.warehouseName}"></label>
          <p class="small muted" style="margin:0">${L('يمكنك إضافة فروع ومخازن أخرى لاحقًا من شاشة «المخازن والتحويلات».', 'You can add more branches and warehouses anytime from Warehouses & Transfers.')}</p>`);
        $('#wCountry', d).onchange = () => {
          const code = $('#wCountry', d).value;
          const preset = COUNTRY_PRESETS[code];
          if (!preset) return;
          state.country = code;
          $('#wCur', d).value = preset.currency;
          $('#wTax', d).value = String(preset.taxRate);
          $('#wTz', d).value = preset.timezone;
        };
      } else if (step === 2) {
        setHtml(body, H`
          <p class="small muted" style="margin:0">${L('اختر أسرع طريقة لملء الكتالوج الآن (لديك حاليًا', 'Choose the fastest way to populate your catalog (currently')} <b class="num">${(DK.catalog || []).length}</b> ${L('صنف):', 'items):')}</p>
          <div class="grid2" style="gap:8px">
            <button class="btn soft" type="button" id="wDemoSuper">${L('تحميل أصناف سوبر ماركت تجريبية', 'Load supermarket sample')}</button>
            <button class="btn soft" type="button" id="wDemoRest">${L('تحميل أصناف مطعم/كافيه تجريبية', 'Load restaurant sample')}</button>
          </div>
          <div class="card stack" style="gap:8px;padding:12px">
            <b class="small">${L('أو أضف أول صنف يدويًا الآن:', 'Or add your first product manually:')}</b>
            <div class="grid3" style="gap:8px">
              <label class="field">${L('اسم الصنف', 'Product name')}<input id="wPName" value="${state.sampleProductName}" placeholder="${L('مثال: شاي أخضر', 'e.g. Green Tea')}"></label>
              <label class="field">${L('السعر', 'Price')}<input id="wPPrice" type="number" min="0" step="any" value="${state.sampleProductPrice}" placeholder="50"></label>
              <label class="field">${L('الكمية', 'Stock')}<input id="wPStock" type="number" min="0" step="any" value="${state.sampleProductStock}"></label>
            </div>
          </div>`);
        const loadDemo = async (profile) => {
          try {
            const res = await api('/api/demo/load', { method: 'POST', body: { profile } });
            toast(L(`تم تحميل ${res.products || ''} صنف تجريبي ✓`, `Loaded ${res.products || ''} sample items ✓`));
            await refreshBasics();
          } catch (e) { $('#onbErr', d).textContent = e.message; }
        };
        $('#wDemoSuper', d).onclick = () => loadDemo('supermarket');
        $('#wDemoRest', d).onclick = () => loadDemo('restaurant');
      } else if (step === 3) {
        setHtml(body, H`
          <div class="grid2" style="gap:10px">
            <div class="card stack" style="gap:8px;padding:12px">
              <b>${L('طابعة الفواتير وملصقات الباركود', 'Receipt & Barcode Printers')}</b>
              <p class="small muted" style="margin:0">${L('جرّب طباعة ملصق باركود قياسي أو بطاقة رف.', 'Preview and print standard barcode or shelf price labels.')}</p>
              <button class="btn soft sm" type="button" id="wOpenLabels">${L('فتح استوديو الملصقات', 'Open Label Studio')}</button>
            </div>
            <div class="card stack" style="gap:8px;padding:12px">
              <b>${L('فحص باركود الميزان الإلكتروني', 'Scale Barcode Decoder Check')}</b>
              <input id="wScaleIn" class="ltr" value="2000123012504" placeholder="2000123012504">
              <div class="small muted" id="wScaleOut"></div>
            </div>
          </div>`);
        $('#wOpenLabels', d).onclick = () => P.openLabelStudio();
        const updateScale = () => {
          const parsed = parseScaleSample($('#wScaleIn', d).value);
          $('#wScaleOut', d).textContent = parsed
            ? L(`صحيح ✓ — PLU: ${parsed.plu} · وزن: ${parsed.kg} كجم · أو سعر: ${parsed.price}`, `Valid ✓ — PLU: ${parsed.plu} · Weight: ${parsed.kg} kg · or Price: ${parsed.price}`)
            : L('أدخل باركود ميزان EAN-13 يبدأ بـ 20–29', 'Enter a 13-digit EAN-13 scale barcode starting with 20–29');
        };
        $('#wScaleIn', d).oninput = updateScale;
        updateScale();
      } else {
        const storeUrl = `${window.location.origin}/store`;
        setHtml(body, H`
          <div class="card stack" style="gap:10px;padding:16px;text-align:center">
            <b style="font-size:18px;color:var(--accent,#059669)">${L('متجرك جاهز للعمل!', 'Your store is ready!')}</b>
            <p class="small muted" style="margin:0">${L('يمكنك الآن معاينة متجرك الإلكتروني أو الدخول مباشرة لشاشة الكاشير لبدء أول عملية بيع.', 'Preview your online storefront or jump directly to POS to ring up your first sale.')}</p>
            <div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap">
              <a class="btn soft" href="/store" target="_blank" rel="noopener">${L('معاينة المتجر الإلكتروني', 'Preview Storefront')}</a>
              <button class="btn" type="button" id="wCopyStore">${L('نسخ رابط المتجر', 'Copy Store URL')}</button>
              <a class="btn" href="#launch" id="wGoLaunch">${L('فحص التكاملات والإطلاق', 'Check Integrations')}</a>
            </div>
            <code class="ltr small muted">${storeUrl}</code>
          </div>
          <div id="wIntBox" class="small muted" style="text-align:center">${L('جاري فحص جاهزية الربط لمصر والخليج…', 'Checking Egypt & Gulf integration readiness…')}</div>`);
        $('#wCopyStore', d).onclick = async () => {
          try { await navigator.clipboard.writeText(storeUrl); toast(L('تم نسخ الرابط ✓', 'URL copied ✓')); } catch { toast(storeUrl); }
        };
        $('#wGoLaunch', d).onclick = () => { try { localStorage.setItem(DONE_KEY, '1'); } catch { /* ignore */ } d.close(); };
        api('/api/commercial/integrations').then((r) => {
          const box = $('#wIntBox', d);
          if (!box) return;
          const items = Array.isArray(r.items) ? r.items : [];
          const ready = items.filter((x) => x.status === 'ready').length;
          box.textContent = L(
            `جاهزية الربط الخارجي: ${ready} من ${items.length} خدمة مُعدّة (يمكنك إكمالها في أي وقت من مركز الإطلاق).`,
            `Integration readiness: ${ready}/${items.length} services configured (complete anytime in Launch Center).`
          );
        }).catch(() => { const box = $('#wIntBox', d); if (box) box.textContent = ''; });
      }
    }

    async function persistStep() {
      $('#onbErr', d).textContent = '';
      if (step === 0) {
        state.businessName = $('#wName', d).value.trim();
        state.phone = $('#wPhone', d).value.trim();
        state.businessType = $('#wType', d).value;
        state.address = $('#wAddr', d).value.trim();
        state.brandColor = $('#wColor', d).value || '#059669';
        if (!state.businessName) {
          $('#onbErr', d).textContent = L('يرجى إدخال اسم المتجر للمتابعة.', 'Please enter your business name to continue.');
          return false;
        }
        await api('/api/settings', {
          method: 'PUT',
          body: { settings: { businessName: state.businessName, phone: state.phone, businessType: state.businessType, address: state.address, brandColor: state.brandColor } },
        });
        await refreshBasics();
      } else if (step === 1) {
        state.country = $('#wCountry', d).value || state.country;
        state.currency = $('#wCur', d).value.trim() || state.currency;
        state.taxRate = Math.max(0, Math.min(50, Number($('#wTax', d).value || 0)));
        state.timezone = ($('#wTz', d).value || '').trim() || state.timezone;
        state.taxIncluded = $('#wTaxInc', d).checked;
        state.warehouseName = $('#wWh', d).value.trim() || state.warehouseName;
        await api('/api/settings', {
          method: 'PUT',
          body: { settings: { country: state.country, currency: state.currency, taxRate: state.taxRate, timezone: state.timezone, taxIncluded: state.taxIncluded } },
        });
        await refreshBasics();
        if (state.warehouseName) {
          const whRes = await api('/api/warehouses').catch(() => ({ warehouses: [] }));
          const list = Array.isArray(whRes.warehouses) ? whRes.warehouses : [];
          if (list.length > 0 && list[0].name !== state.warehouseName) {
            await api(`/api/warehouses/${encodeURIComponent(list[0].id)}`, { method: 'PUT', body: { name: state.warehouseName } });
          } else if (list.length === 0) {
            await api('/api/warehouses', { method: 'POST', body: { name: state.warehouseName, code: 'MAIN' } });
          }
        }
      } else if (step === 2) {
        state.sampleProductName = ($('#wPName', d).value || '').trim();
        state.sampleProductPrice = ($('#wPPrice', d).value || '').trim();
        state.sampleProductStock = ($('#wPStock', d).value || '10').trim();
        if (state.sampleProductName && Number(state.sampleProductPrice) >= 0) {
          await api('/api/products', {
            method: 'POST',
            body: { name: state.sampleProductName, price: Number(state.sampleProductPrice || 0), stock: Number(state.sampleProductStock || 10) },
          });
          toast(L('تمت إضافة أول صنف ✓', 'First product added ✓'));
        }
      }
      return true;
    }

    $('#onbSkip', d).onclick = () => {
      try { localStorage.setItem(DONE_KEY, '1'); } catch { /* localStorage optional in restricted contexts */ }
      d.close();
    };
    $('#onbPrev', d).onclick = () => {
      if (step > 0) { step--; renderStep(); }
    };
    $('#onbNext', d).onclick = async () => {
      try {
        const ok = await persistStep();
        if (!ok) return;
        if (step < 4) {
          step++;
          renderStep();
        } else {
          try { localStorage.setItem(DONE_KEY, '1'); } catch { /* localStorage optional in restricted contexts */ }
          d.close();
          toast(L('تم إكمال إعداد المتجر بنجاح ✓', 'Store setup complete ✓'));
          window.location.hash = '#pos';
        }
      } catch (e) {
        $('#onbErr', d).textContent = (e && e.message) || L('تعذر حفظ البيانات.', 'Failed to save changes.');
      }
    };
    renderStep();
  };

  // Gently offer wizard once for brand-new empty owner stores (never blocks staff or existing stores).
  setTimeout(() => {
    try {
      if (localStorage.getItem(DONE_KEY) === '1') return;
      if (!DK.B || DK.B.role !== 'owner') return;
      if ((DK.catalog || []).length > 0 || (DK.B.businessName || '').trim()) return;
      P.openOnboardingWizard(0);
    } catch { /* ignore */ }
  }, 1800);
})();
