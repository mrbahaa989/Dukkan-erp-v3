/* Dukkan ERP — Field Sales Rep Android/Mobile App (Opens on Sell, QR+PIN Pairing, Attendance, Live GPS, Mock Lock, SOS, Camera Scan, Native Bluetooth, Offline-first) */
(function () {
  'use strict';
  const DK = () => window.DK;
  const api = (...a) => DK().api(...a);
  const esc = (s) => DK().esc(s);
  const H = (...a) => (DK().html || window.safeHtml)(...a);
  const R = (s) => (DK().raw || window.rawHtml)(s);
  const setHtml = (el, val) => (DK().setHtml || window.DK_SAFE.setHtml)(el, val);
  const num = (n) => DK().num(n);
  const money = (n) => DK().money(n);
  const toast = (m) => DK().toast(m);
  const cur = () => DK().B?.currency || 'ج.م';
  const native = () => window.DKRepNative;
  const LS_CACHE = 'dukkan_rep_cache_v2';
  const LS_DEV_TOK = 'dukkan_rep_device_token';

  const saveCache = (d) => { try { localStorage.setItem(LS_CACHE, JSON.stringify({ ...d, cachedAt: new Date().toISOString() })); } catch { /* ignore */ } };
  const loadCache = () => { try { return JSON.parse(localStorage.getItem(LS_CACHE) || 'null'); } catch { return null; } };
  const newUuid = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `rep-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`);
  const hm = (iso) => {
    if (!iso) return '';
    try { return new Date(iso).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
  };

  let trackingTimer = null;
  let hashCleanupFn = null;

  function ensureStyles() {
    if (document.getElementById('dk-rep-app-style')) return;
    const st = document.createElement('style');
    st.id = 'dk-rep-app-style';
    st.textContent = `
      .rpa-wrap{display:grid;gap:10px;padding-bottom:88px}
      .rpa-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:10px 12px}
      .rpa-tabs{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:5px}
      .rpa-tab{border:0;background:transparent;color:var(--muted,#52605d);border-radius:9px;min-height:44px;font:inherit;font-size:12px;font-weight:600;cursor:pointer;padding:6px 4px;white-space:nowrap}
      .rpa-tab.active{background:var(--accent,#059669);color:#fff}
      .rpa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));gap:10px}
      .rpa-card{background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:13px;display:grid;gap:8px}
      .rpa-warn{background:#fffbeb;border:1px solid #f59e0b66;color:#92400e;border-radius:10px;padding:10px 12px;font-size:12.5px}
      .rpa-bad{background:#fef2f2;border:1px solid #dc262666;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:12.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .rpa-upd{background:#ecfdf5;border:1px solid #05966955;color:#065f46;border-radius:10px;padding:10px 12px;font-size:12.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .rpa-goal{background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:11px 13px;display:grid;gap:6px}
      .rpa-goal-bar{height:8px;background:var(--surface2,#e8efec);border-radius:99px;overflow:hidden}
      .rpa-goal-bar > b{display:block;height:100%;background:var(--accent,#059669)}
      .rpa-row-btn{min-height:44px}
      .rpa-sos-btn{background:#dc2626;color:#fff;border:1px solid #b91c1c;min-height:40px;padding:0 12px;border-radius:9px;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap}
      .rpa-cart-line{display:grid;grid-template-columns:1fr auto;gap:6px;padding:8px 0;border-bottom:1px solid var(--line,#e2e8e6)}
      .rpa-meta{font-size:12px;color:var(--muted,#5b6b68)}
      .rpa-search-row{display:flex;gap:6px;align-items:stretch}
      .rpa-search-row input{flex:1;min-height:44px}
      .rpa-shift-on{color:#047857;font-weight:600}
      @media(max-width:720px){
        .rpa-tabs{position:fixed;bottom:0;left:0;right:0;z-index:80;border-radius:0;border-inline:0;border-bottom:0;padding:4px 6px calc(4px + env(safe-area-inset-bottom,0px));box-shadow:0 -4px 16px rgba(0,0,0,.06)}
        .rpa-tab{font-size:11.5px;min-height:46px}
        .rpa-wrap{padding-bottom:96px}
      }
      @media(min-width:960px){
        .rpa-sell-layout{display:grid;grid-template-columns:1.3fr .9fr;gap:14px;align-items:start}
      }
    `;
    document.head.appendChild(st);
  }

  async function getGeoWithMeta(opts = {}) {
    if (native()?.getLocation) {
      return await native().getLocation(opts);
    }
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
          isMock: false,
          capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        }),
        () => resolve(null),
        { enableHighAccuracy: opts.highAccuracy !== false, timeout: 5000, maximumAge: 30000 }
      );
    });
  }

  const RV = () => window.DK_REP_APP_VIEWS;
  const showPostSaleDialog = (...a) => RV().showPostSaleDialog(...a);
  const openPairingDialog = (...a) => RV().openPairingDialog(...a);

  window.DKP = window.DKP || {};
  window.DKP.rep = async function renderRepApp(main) {
    ensureStyles();
    // Opens DIRECTLY on Sell tab!
    let activeTab = 'sell';
    let selectedRepId = '';
    let state = null;
    let catalog = [];
    let cart = [];
    let selectedCustomerId = '';
    let searchTerm = '';
    let payMethod = 'cash';
    let discountVal = 0;
    let paidVal = '';
    let currentBuildCode = 0;
    let lastMockBlocked = false;

    native()?.getDeviceInfo?.().then((info) => {
      if (info && Number.isFinite(Number(info.buildCode))) currentBuildCode = Number(info.buildCode);
    }).catch(() => {});

    async function sendLocationPing(geoOverride = null) {
      if (!state?.activeShift) return;
      const geo = geoOverride || await getGeoWithMeta({ highAccuracy: true });
      if (!geo) return;
      const battery = await native()?.getBatteryLevel?.();
      const payload = {
        repId: state.rep.id,
        lat: geo.lat,
        lng: geo.lng,
        accuracy: geo.accuracy,
        speed: geo.speed,
        isMock: Boolean(geo.isMock),
        battery,
        capturedAt: geo.capturedAt,
        clientId: newUuid(),
      };
      try {
        const res = await api('/api/rep/location', { method: 'POST', body: payload });
        const wasLocked = lastMockBlocked || Boolean(state.rep.mockLocationLocked);
        lastMockBlocked = Boolean(res.mockLocationLocked);
        state.rep.mockLocationLocked = lastMockBlocked;
        if (wasLocked && !lastMockBlocked) {
          toast('تم التحقق من موقعك الحقيقي وإعادة تفعيل البيع');
          paint();
        }
      } catch (err) {
        if (err.offline && window.DKSync?.enqueue) {
          await window.DKSync.enqueue({ entity: 'rep-location', operation: 'create', entityId: payload.clientId, payload });
        } else if (err.status === 403 && err.data?.code === 'mock_location') {
          lastMockBlocked = true;
          state.rep.mockLocationLocked = true;
          toast(err.message);
          paint();
        }
      }
    }

    function syncTrackingLoop() {
      if (trackingTimer) { clearInterval(trackingTimer); trackingTimer = null; }
      if (hashCleanupFn) { window.removeEventListener('hashchange', hashCleanupFn); hashCleanupFn = null; }
      if (state?.activeShift) {
        const devTok = (() => { try { return localStorage.getItem(LS_DEV_TOK) || ''; } catch { return ''; } })();
        native()?.startTracking?.({ apiUrl: window.DK_REMOTE || window.DK_SERVER || (location.origin + (window.DK_TENANT_BASE || '')), deviceToken: devTok, intervalMs: 60000, shiftId: state.activeShift.id }).catch(() => {});
        sendLocationPing();
        trackingTimer = setInterval(() => {
          if (!document.body.contains(main) || !/^#rep(?:$|[/?])/.test(location.hash || '')) {
            clearInterval(trackingTimer);
            trackingTimer = null;
            return;
          }
          sendLocationPing();
        }, 60000);
        hashCleanupFn = () => {
          if (!/^#rep(?:$|[/?])/.test(location.hash || '')) {
            if (trackingTimer) { clearInterval(trackingTimer); trackingTimer = null; }
            window.removeEventListener('hashchange', hashCleanupFn);
            hashCleanupFn = null;
          }
        };
        window.addEventListener('hashchange', hashCleanupFn);
      } else {
        native()?.stopTracking?.().catch(() => {});
      }
    }

    async function loadData(repIdOverride = '') {
      const q = repIdOverride ? `?repId=${encodeURIComponent(repIdOverride)}` : '';
      try {
        const [me, cat] = await Promise.all([api(`/api/rep/me${q}`), api(`/api/rep/catalog${q}`)]);
        state = me;
        catalog = cat.products || [];
        selectedRepId = me.rep.id;
        lastMockBlocked = Boolean(me.rep.mockLocationLocked);
        saveCache({ state, catalog });
        syncTrackingLoop();
      } catch (err) {
        const cached = loadCache();
        if (err.offline && cached?.state) {
          state = cached.state;
          catalog = cached.catalog || [];
          selectedRepId = state.rep.id;
          lastMockBlocked = Boolean(state.rep.mockLocationLocked);
          toast('وضع الأوفلاين: تعمل الآن بآخر بيانات محلية محفوظة');
        } else {
          setHtml(main, H`<div class="page"><div class="card empty">
            <b>تعذر فتح تطبيق المندوبة</b>
            <p class="small muted">${err.message}</p>
            <div class="row" style="gap:8px;justify-content:center;flex-wrap:wrap">
              <button class="btn primary" type="button" id="openPairOnErr">ربط جهاز جديد بـ QR</button>
              ${DK().owner() ? R('<a class="btn" href="#reps">اذهب لإضافة مندوب أولًا</a>') : ''}
            </div>
          </div></div>`);
          const pb = main.querySelector('#openPairOnErr');
          if (pb) pb.onclick = () => openPairingDialog(async () => { const ok = await loadData(); if (ok) paint(); });
          return false;
        }
      }
      return true;
    }

    async function sendOrQueue(apiPath, entity, payload, optimisticMsg) {
      const clientId = newUuid();
      const body = { ...payload, clientId, repId: state.rep.id };
      try {
        const out = await api(apiPath, { method: 'POST', body });
        return { online: true, out };
      } catch (err) {
        if (err.offline && window.DKSync?.enqueue) {
          await window.DKSync.enqueue({ entity, operation: 'create', entityId: clientId, payload: body });
          toast(optimisticMsg || 'تم الحفظ أوفلاين وسيُزامَن تلقائيًا عند عودة الإنترنت');
          return { online: false, clientId };
        }
        throw err;
      }
    }

    async function handleToggleShift() {
      const rep = state.rep;
      if (state.activeShift) {
        const ok = await DK().confirmDialog('هل تريد إنهاء يوم العمل وإيقاف تتبع الموقع فورًا؟');
        if (!ok) return;
        const geo = await getGeoWithMeta({ highAccuracy: true });
        try {
          await sendOrQueue('/api/rep/shift/end', 'rep-shift-end', { geo }, 'تم تسجيل نهاية اليوم أوفلاين');
          state.activeShift = null;
          syncTrackingLoop();
          toast('تم إنهاء اليوم وإيقاف التتبع');
          await loadData(selectedRepId); paint();
        } catch (err) { toast(err.message); }
        return;
      }
      let consentAccepted = Boolean(rep.trackingConsentAt);
      if (!consentAccepted) {
        const agreed = await DK().confirmDialog('موافقة على تتبع الموقع: سيتم إرسال موقعك الجغرافي أثناء ساعات العمل فقط (بين «ابدأ اليوم» و«أنهي اليوم») لحماية المندوبات ومتابعة خطوط السير، ويتوقف التتبع تلقائيًا عند إنهاء اليوم مع ظهور إشعار دائم طوال تشغيله. هل توافقين؟');
        if (!agreed) return;
        consentAccepted = true;
      }
      const geo = await getGeoWithMeta({ highAccuracy: true });
      if (geo?.isMock) {
        lastMockBlocked = true;
        state.rep.mockLocationLocked = true;
        paint();
        return toast('تم اكتشاف موقع وهمي (Fake GPS) — يرجى إيقافه قبل بدء اليوم');
      }
      try {
        const res = await sendOrQueue('/api/rep/shift/start', 'rep-shift-start', { geo, isMock: Boolean(geo?.isMock), consentAccepted }, 'تم تسجيل بداية اليوم أوفلاين');
        state.activeShift = res.online ? res.out.shift : { id: 'offline-shift', startedAt: new Date().toISOString() };
        syncTrackingLoop();
        toast('بدأ يوم العمل — التتبع يعمل الآن');
        await loadData(selectedRepId); paint();
      } catch (err) {
        if (err.data?.code === 'mock_location') { lastMockBlocked = true; state.rep.mockLocationLocked = true; paint(); }
        toast(err.message);
      }
    }

    async function handleSos() {
      const ok = await DK().confirmDialog('تأكيد إرسال نداء طوارئ فوري مع موقعك الحالي لصاحب المحل؟');
      if (!ok) return;
      const geo = await getGeoWithMeta({ highAccuracy: true, timeout: 6000 });
      try {
        await sendOrQueue('/api/rep/sos', 'rep-sos', { geo, note: 'نداء طوارئ من تطبيق المندوبة' }, 'تم حفظ نداء الطوارئ أوفلاين وسيُرسل فورًا عند عودة الشبكة');
        toast('تم إرسال نداء الطوارئ وموقعك لصاحب المحل');
      } catch (err) { toast(err.message); }
    }

    const modalCtx = {
      getState: () => state,
      getCatalog: () => catalog,
      getGeoWithMeta,
      sendOrQueue,
      setSelectedCustomerId: (v) => { selectedCustomerId = v; },
      reloadAndPaint: async () => { await loadData(selectedRepId); paint(); },
    };
    const openAddCustomerModal = () => RV().openAddCustomerModal(modalCtx);
    const openCollectionModal = (party) => RV().openCollectionModal(party, modalCtx);
    const openNoSaleModal = (party) => RV().openNoSaleModal(party, modalCtx);
    const openStockRequestModal = (isTransfer = false) => RV().openStockRequestModal(isTransfer, modalCtx);
    const openReturnModal = (prePartyId = '') => RV().openReturnModal(prePartyId, modalCtx);

    function addToCart(prod, unitName = null) {
      const unitObj = unitName && (prod.unitConversions || []).find((u) => u.name === unitName);
      const uName = unitObj ? unitObj.name : prod.unit;
      const uFactor = unitObj ? Number(unitObj.factor) : 1;
      const uPrice = unitObj ? Number(unitObj.price) : Number(prod.price);
      const idx = cart.findIndex((c) => c.productId === prod.id && c.unit === uName);
      if (idx >= 0) cart[idx].qty += 1;
      else cart.push({ productId: prod.id, name: prod.name, unit: uName, unitFactor: uFactor, price: uPrice, qty: 1 });
      paint();
    }

    function paint() {
      const rep = state.rep;
      const m = state.metrics;
      const custs = state.customers || [];
      const selectedCust = custs.find((c) => c.id === selectedCustomerId) || null;
      const subtotal = Math.round(cart.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100;
      const discNum = Math.min(subtotal, Math.max(0, Number(discountVal) || 0));
      const discPct = subtotal > 0 ? Math.round((discNum / subtotal) * 10000) / 100 : 0;
      const total = Math.max(0, Math.round((subtotal - discNum) * 100) / 100);
      const creditAdd = payMethod === 'credit' ? Math.max(0, total - (Number(paidVal) || 0)) : 0;
      const showCreditWarn = selectedCust && creditAdd > 0 && selectedCust.creditLimit > 0 && (selectedCust.balance + creditAdd) > selectedCust.creditLimit + 0.01;
      const needsCreditApproval = payMethod === 'credit' && creditAdd > 0 && state.settings?.requireCreditApproval !== false;
      const isMockBlocked = (lastMockBlocked || Boolean(rep.mockLocationLocked)) && state.settings?.blockMockLocation !== false;
      const rel = state.appRelease;
      const hasUpdate = rel && Number(rel.buildCode) > 0 && native()?.isNative?.() && Number(rel.buildCode) > currentBuildCode;
      const dailyTarget = Number(rep.dailyTarget || 0);
      const targetPct = dailyTarget > 0 ? Math.min(100, Math.round((Number(m.salesTotal || 0) / dailyTarget) * 100)) : 0;

      setHtml(main, H`<div class="page rpa-wrap">
        ${hasUpdate ? H`<div class="rpa-upd">
          <span style="flex:1">يتوفر تحديث جديد للتطبيق (نسخة ${rel.latestVersion || rel.buildCode})${rel.notes ? ' — ' + rel.notes : ''}</span>
          ${rel.downloadUrl ? H`<a class="btn sm primary" href="${(window.safeUrl || ((x) => x))(rel.downloadUrl)}" target="_blank" rel="noopener">تحديث الآن</a>` : ''}
        </div>` : ''}

        ${isMockBlocked ? R(`<div class="rpa-bad">
          <span style="flex:1"><b>تم إيقاف البيع مؤقتًا:</b> تم اكتشاف موقع وهمي (Fake GPS) على جهازك وإبلاغ صاحب المحل. أوقفي تطبيق الموقع الوهمي ثم اضغطي إعادة الفحص.</span>
          <button class="btn sm" type="button" id="recheckGpsBtn">إعادة فحص الموقع</button>
        </div>`) : ''}

        <div class="rpa-head">
          <div>
            <b style="font-size:15.5px">${rep.name}</b>
            <div class="rpa-meta">${state.activeShift ? H`<span class="rpa-shift-on">يوم العمل جارٍ منذ ${hm(state.activeShift.startedAt)}</span>` : 'خارج يوم العمل'} · ${navigator.onLine ? 'متصل' : 'أوفلاين'}</div>
          </div>
          <span class="spacer"></span>
          ${state.allReps?.length > 1 ? H`<select id="switchRepSel" style="min-height:44px">${state.allReps.map((r) => H`<option value="${r.id}" ${r.id === rep.id ? 'selected' : ''}>${r.name}</option>`)}</select>` : ''}
          <button class="btn sm ${state.activeShift ? '' : 'primary'}" type="button" id="shiftToggleBtn" style="min-height:44px">${state.activeShift ? 'أنهي اليوم' : 'ابدأ اليوم'}</button>
          <button class="rpa-sos-btn" type="button" id="sosBtn" style="min-height:44px">طوارئ</button>
          <button class="btn sm" type="button" id="repRefreshBtn" style="min-height:44px">تحديث</button>
        </div>

        <nav class="rpa-tabs" role="tablist">
          <button class="rpa-tab ${activeTab === 'sell' ? 'active' : ''}" type="button" data-atab="sell">البيع (${num(cart.length)})</button>
          <button class="rpa-tab ${activeTab === 'route' ? 'active' : ''}" type="button" data-atab="route">العملاء</button>
          <button class="rpa-tab ${activeTab === 'stock' ? 'active' : ''}" type="button" data-atab="stock">عهدتي</button>
          <button class="rpa-tab ${activeTab === 'expenses' ? 'active' : ''}" type="button" data-atab="expenses">مصروفات</button>
          <button class="rpa-tab ${activeTab === 'summary' ? 'active' : ''}" type="button" data-atab="summary">يومي</button>
        </nav>

        <div id="rpaBody"></div>
      </div>`);

      const sw = main.querySelector('#switchRepSel');
      if (sw) sw.onchange = async () => { selectedRepId = sw.value; cart = []; await loadData(selectedRepId); paint(); };
      main.querySelector('#repRefreshBtn').onclick = async () => { await loadData(selectedRepId); paint(); toast('تم التحديث'); };
      main.querySelector('#shiftToggleBtn').onclick = handleToggleShift;
      main.querySelector('#sosBtn').onclick = handleSos;
      const recheck = main.querySelector('#recheckGpsBtn');
      if (recheck) recheck.onclick = async () => {
        const g = await getGeoWithMeta({ highAccuracy: true });
        if (!g) return toast('تعذر التقاط إشارة GPS');
        if (g.isMock) return toast('ما زال الموقع الوهمي مفعّلًا على الجهاز');
        if (state.activeShift) await sendLocationPing(g);
        else toast('الموقع الحقيقي سليم — اضغطي ابدأ اليوم');
      };
      main.querySelectorAll('[data-atab]').forEach((b) => { b.onclick = () => { activeTab = b.dataset.atab; paint(); }; });

      const body = main.querySelector('#rpaBody');

      if (activeTab === 'sell') {
        const filtered = catalog.filter((p) => !searchTerm || p.name.includes(searchTerm) || (p.barcode || '').includes(searchTerm) || (p.sku || '').includes(searchTerm));
        const pendingCredits = (state.creditRequests || []).filter((c) => c.status === 'pending');

        setHtml(body, H`<div class="stack" style="gap:10px">
          <div class="rpa-goal">
            <div class="row" style="font-size:13px">
              <span>مبيعات اليوم: <b class="mono">${num(m.salesTotal)}</b> ${dailyTarget > 0 ? H`/ الهدف <span class="mono">${num(dailyTarget)}</span> (${num(targetPct)}%)` : cur()}</span>
              <span class="spacer"></span>
              <span>عمولتك: <b class="mono" style="color:var(--accent,#059669)">${num(m.commissionDue)} ${cur()}</b></span>
            </div>
            ${dailyTarget > 0 ? H`<div class="rpa-goal-bar"><b style="width:${targetPct}%"></b></div>` : ''}
          </div>

          ${pendingCredits.length ? H`<div class="rpa-warn">لديك <b>${num(pendingCredits.length)}</b> طلب بيع آجل بانتظار موافقة صاحب المحل.</div>` : ''}

          <div class="rpa-sell-layout">
            <div class="stack" style="gap:10px">
              <div class="rpa-search-row">
                <input id="repSearch" type="search" placeholder="ابحث باسم الصنف أو الباركود..." value="${searchTerm}" style="min-height:44px">
                <button class="btn sm rpa-row-btn" type="button" id="clearRepSearch" style="min-height:44px"${R(searchTerm ? '' : ' hidden')}>مسح</button>
                <button class="btn sm rpa-row-btn" type="button" id="scanBcBtn" style="min-height:44px">مسح باركود</button>
              </div>
              <div id="repProdList"></div>
            </div>

            <div class="card stack" style="gap:10px;margin-top:10px">
              <h3 style="margin:0">فاتورة البيع</h3>
              <label class="field">العميل<select id="sellCustSel"><option value="">عميل نقدي عابر</option>${custs.map((c) => H`<option value="${c.id}" ${c.id === selectedCustomerId ? 'selected' : ''}>${c.name} (رصيد: ${num(c.balance)}${c.assigned === false ? ' · خارج الخط' : ''})</option>`)}</select></label>
              ${cart.length ? cart.map((l, i) => H`<div class="rpa-cart-line">
                <div><b>${l.name}</b><div class="rpa-meta">${l.unit} × <span class="mono">${num(l.price)}</span></div></div>
                <div class="row" style="gap:4px">
                  <input type="number" step="0.5" min="0.1" value="${l.qty}" data-cart-q="${i}" style="width:68px;min-height:44px">
                  <button class="btn xs danger" type="button" data-cart-rm="${i}" style="min-height:44px;min-width:44px">×</button>
                </div>
              </div>`) : R('<p class="rpa-meta">اختر أصنافًا من القائمة لإضافتها للفاتورة.</p>')}
              <div class="grid2" style="gap:8px">
                <label class="field">الخصم (بحد ${num(rep.maxDiscountPercent)}%)<input id="sellDisc" type="number" step="0.01" min="0" value="${discountVal}"></label>
                <label class="field">طريقة الدفع<select id="sellMethod"><option value="cash" ${payMethod === 'cash' ? 'selected' : ''}>نقدي</option><option value="card" ${payMethod === 'card' ? 'selected' : ''}>بطاقة / مدى</option><option value="wallet" ${payMethod === 'wallet' ? 'selected' : ''}>محفظة إلكترونية</option><option value="transfer" ${payMethod === 'transfer' ? 'selected' : ''}>تحويل بنكي</option><option value="credit" ${payMethod === 'credit' ? 'selected' : ''}>آجل (بموافقة المالك)</option></select></label>
              </div>
              ${payMethod === 'credit' ? H`<label class="field">المدفوع مقدمًا (اختياري)<input id="sellPaid" type="number" step="0.01" min="0" value="${paidVal}" placeholder="0"></label>` : ''}
              ${discPct > rep.maxDiscountPercent ? H`<div class="rpa-warn">الخصم (${discPct}%) أعلى من الحد المسموح لك (${rep.maxDiscountPercent}%)</div>` : ''}
              ${needsCreditApproval ? R('<div class="rpa-warn">البيع الآجل سيُرسل لصاحب المحل للاعتماد قبل إصدار الفاتورة.</div>') : ''}
              ${showCreditWarn ? H`<div class="rpa-warn">تنبيه ائتماني: سيتجاوز العميل حد الائتمان (${num(selectedCust.creditLimit)}).</div>` : ''}
              <div class="row" style="font-size:16px"><b>الإجمالي</b><span class="spacer"></span><b class="mono">${R(money(total))}</b></div>
              <button class="btn primary rpa-row-btn" type="button" id="repCheckoutBtn" ${!cart.length || discPct > rep.maxDiscountPercent || isMockBlocked ? 'disabled' : ''}>${needsCreditApproval ? 'إرسال طلب البيع الآجل للمالك' : 'تأكيد البيع وإصدار الفاتورة'}</button>
            </div>
          </div>
        </div>`);

        const prodListEl = body.querySelector('#repProdList');
        const clrBtn = body.querySelector('#clearRepSearch');
        const renderProdList = () => {
          const qLow = String(searchTerm || '').trim().toLowerCase();
          const list = catalog.filter((p) => !qLow || `${p.name || ''} ${p.barcode || ''} ${p.sku || ''}`.toLowerCase().includes(qLow));
          if (clrBtn) clrBtn.hidden = !searchTerm;
          setHtml(prodListEl, list.length ? H`<div class="rpa-grid">${list.slice(0, 40).map((p) => H`<div class="rpa-card">
            <div class="row"><b>${p.name}</b><span class="spacer"></span><b class="mono">${num(p.price)}</b></div>
            <div class="rpa-meta">المتاح بعهدتك: <b class="mono">${num(p.vanStock)}</b> ${p.unit}</div>
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <button class="btn sm primary rpa-row-btn" type="button" style="min-height:44px" data-add-p="${p.id}" data-add-u="" ${p.vanStock <= 0 ? 'disabled' : ''}>+ ${p.unit}</button>
              ${(p.unitConversions || []).map((u) => H`<button class="btn sm rpa-row-btn" type="button" style="min-height:44px" data-add-p="${p.id}" data-add-u="${u.name}" ${p.vanStock < u.factor ? 'disabled' : ''}>+ ${u.name} (${num(u.price)})</button>`)}
            </div>
          </div>`)}</div>` : H`<div class="card empty">
            <b>${catalog.length ? 'لا توجد أصناف مطابقة للبحث' : 'لا توجد أصناف متاحة بعهدتك حاليًا'}</b>
            <p class="small muted">${catalog.length ? 'جرّب اسمًا أو باركودًا مختلفًا أو امسح مربع البحث.' : 'يمكنك طلب بضاعة من تبويب «الطلبات» ليعتمدها صاحب المحل.'}</p>
            ${searchTerm ? R('<button class="btn sm" type="button" id="emptyClearSearch" style="min-height:44px">إظهار كل الأصناف</button>') : ''}
          </div>`);
          prodListEl.querySelectorAll('[data-add-p]').forEach((b) => (b.onclick = () => {
            const prod = catalog.find((x) => x.id === b.dataset.addP);
            if (prod) addToCart(prod, b.dataset.addU || null);
          }));
          const eClr = prodListEl.querySelector('#emptyClearSearch');
          if (eClr) eClr.onclick = () => { searchTerm = ''; searchEl.value = ''; renderProdList(); searchEl.focus(); };
        };
        renderProdList();
        let searchDebounce = null;
        const searchEl = body.querySelector('#repSearch');
        searchEl.oninput = (e) => {
          searchTerm = e.target.value;
          clearTimeout(searchDebounce);
          searchDebounce = setTimeout(renderProdList, 90);
        };
        if (clrBtn) clrBtn.onclick = () => { searchTerm = ''; searchEl.value = ''; renderProdList(); searchEl.focus(); };
        body.querySelector('#scanBcBtn').onclick = async () => {
          const code = await native()?.scanBarcode?.();
          if (!code) return toast('لم يتم التقاط باركود');
          const match = catalog.find((p) => p.barcode === code || p.sku === code);
          if (match) {
            addToCart(match);
            toast(`تمت إضافة: ${match.name}`);
          } else {
            searchTerm = code;
            searchEl.value = code;
            renderProdList();
            toast(`لم يُعثر على صنف بالباركود ${code}`);
          }
        };
        body.querySelector('#sellCustSel').onchange = (e) => { selectedCustomerId = e.target.value; paint(); };
        body.querySelector('#sellDisc').onchange = (e) => { discountVal = Number(e.target.value) || 0; paint(); };
        body.querySelector('#sellMethod').onchange = (e) => { payMethod = e.target.value; paint(); };
        const paidEl = body.querySelector('#sellPaid'); if (paidEl) paidEl.oninput = (e) => { paidVal = e.target.value; };
        void filtered;
        body.querySelectorAll('[data-cart-q]').forEach((inp) => (inp.onchange = () => {
          const v = Number(inp.value);
          if (v > 0) cart[Number(inp.dataset.cartQ)].qty = v;
          paint();
        }));
        body.querySelectorAll('[data-cart-rm]').forEach((b) => (b.onclick = () => { cart.splice(Number(b.dataset.cartRm), 1); paint(); }));
        body.querySelector('#repCheckoutBtn').onclick = async () => {
          // ALWAYS capture GPS + isMock on every sale (including walk-in cash)
          const geo = await getGeoWithMeta({ highAccuracy: true });
          if (geo?.isMock) {
            lastMockBlocked = true;
            state.rep.mockLocationLocked = true;
            paint();
            return toast('تم إيقاف البيع لاكتشاف موقع وهمي (Fake GPS) وتم إبلاغ المالك');
          }
          const payload = {
            partyId: selectedCustomerId || null,
            items: cart.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, price: l.price })),
            discount: discNum,
            method: payMethod,
            ...(payMethod === 'credit' ? { paid: Number(paidVal) || 0 } : {}),
            geo,
            isMock: Boolean(geo?.isMock),
          };
          try {
            const res = await sendOrQueue('/api/rep/sales', 'rep-sale', payload, 'تم حفظ الفاتورة أوفلاين وستُزامَن تلقائيًا');
            if (res.online && res.out?.pendingApproval) {
              cart = []; discountVal = 0; paidVal = '';
              toast('تم رفع طلب البيع الآجل للمالك — ستظهر الفاتورة فور اعتمادها');
              await loadData(selectedRepId); paint();
              return;
            }
            const saleObj = res.online
              ? res.out.sale
              : { id: 'offline-' + res.clientId, no: 'أوفلاين', at: new Date().toISOString(), items: cart, subtotal, discount: discNum, total, method: payMethod, paid: payMethod === 'credit' ? Number(paidVal) || 0 : total, creditAmount: creditAdd, customer: selectedCust?.name || '' };
            const warnings = res.online ? (res.out.warnings || []) : (showCreditWarn ? ['تم تسجيل تنبيه ائتماني محليًا'] : []);
            cart = []; discountVal = 0; paidVal = '';
            showPostSaleDialog(saleObj, rep, selectedCust?.phone || '', warnings);
            await loadData(selectedRepId); paint();
          } catch (err) {
            if (err.data?.code === 'mock_location') { lastMockBlocked = true; state.rep.mockLocationLocked = true; paint(); }
            toast(err.message);
          }
        };
      } else if (activeTab === 'route') {
        const visitedSet = new Set((state.todayVisits || []).map((v) => v.partyId));
        const routeCusts = custs.filter((c) => c.assigned !== false);
        const otherCusts = custs.filter((c) => c.assigned === false);
        const renderCustCard = (c) => H`<div class="rpa-card">
            <div class="row"><b>${c.name}</b><span class="spacer"></span><span class="rpa-meta">${visitedSet.has(c.id) ? 'تمت زيارته اليوم' : (c.assigned === false ? 'خارج خط السير' : 'لم يُزر بعد')}</span></div>
            <div class="rpa-meta">${c.phone || 'بدون هاتف'}${c.address ? ' · ' + c.address : ''}</div>
            <div class="rpa-meta">المديونية: <b class="mono">${num(c.balance)}</b>${c.creditLimit > 0 ? H` · حد الائتمان: <span class="mono">${num(c.creditLimit)}</span>` : ''}</div>
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <button class="btn sm primary rpa-row-btn" type="button" data-sell-c="${c.id}">بيع</button>
              <button class="btn sm rpa-row-btn" type="button" data-col-c="${c.id}">تحصيل</button>
              <button class="btn sm rpa-row-btn" type="button" data-ret-c="${c.id}">مرتجع</button>
              <button class="btn sm rpa-row-btn" type="button" data-ns-c="${c.id}">عدم بيع</button>
            </div>
          </div>`;
        setHtml(body, H`<div class="stack" style="gap:10px">
          <div class="row" style="align-items:center"><h3 style="margin:0">عملاء خط السير (${num(routeCusts.length)})</h3><span class="spacer"></span><button class="btn primary sm rpa-row-btn" type="button" id="repNewCustBtn">+ عميل جديد</button></div>
          ${routeCusts.length
            ? H`<div class="rpa-grid">${routeCusts.map(renderCustCard)}</div>`
            : (otherCusts.length
              ? R('<div class="rpa-meta">لا يوجد عملاء مخصصون لخط سيرك بعد — يمكنك البيع لأي عميل بالأسفل أو إضافة عميل جديد.</div>')
              : R('<div class="card empty"><b>لا يوجد عملاء بعد.</b><button class="btn primary" type="button" id="emptyNewCust">+ أضف أول عميل</button></div>'))}
          ${otherCusts.length ? H`<h3 style="margin:8px 0 0">عملاء آخرون متاحون للبيع (${num(otherCusts.length)})</h3><div class="rpa-grid">${otherCusts.map(renderCustCard)}</div>` : ''}
        </div>`);
        body.querySelector('#repNewCustBtn').onclick = openAddCustomerModal;
        const ec = body.querySelector('#emptyNewCust'); if (ec) ec.onclick = openAddCustomerModal;
        body.querySelectorAll('[data-sell-c]').forEach((b) => (b.onclick = () => { selectedCustomerId = b.dataset.sellC; activeTab = 'sell'; paint(); }));
        body.querySelectorAll('[data-col-c]').forEach((b) => (b.onclick = () => openCollectionModal(custs.find((x) => x.id === b.dataset.colC))));
        body.querySelectorAll('[data-ret-c]').forEach((b) => (b.onclick = () => openReturnModal(b.dataset.retC)));
        body.querySelectorAll('[data-ns-c]').forEach((b) => (b.onclick = () => openNoSaleModal(custs.find((x) => x.id === b.dataset.nsC))));
      } else if (activeTab === 'stock') {
        const items = state.inventory || [];
        setHtml(body, H`<div class="stack" style="gap:12px">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn primary sm rpa-row-btn" type="button" id="reqStockBtn">+ طلب بضاعة من المخزن</button>
            <button class="btn sm rpa-row-btn" type="button" id="trRepBtn">تحويل لمندوبة أخرى</button>
            <button class="btn sm rpa-row-btn" type="button" id="retCustBtn">مرتجع عميل</button>
          </div>
          ${items.length ? H`<div class="rpa-grid">${items.map((it) => H`<div class="rpa-card">
            <div class="row"><b>${it.name}</b><span class="spacer"></span><b class="mono">${num(it.remainingGood)} ${it.unit}</b></div>
            <div class="rpa-meta">مستلم: ${num(it.received)} · مباع: ${num(it.sold)} · مرتجع سليم: ${num(it.returnedGood)} · تالف: ${num(it.remainingDamaged)}</div>
          </div>`)}</div>` : R('<div class="card empty"><b>لا توجد بضاعة بعهدتك حاليًا.</b></div>')}
          <div class="card stack" style="gap:6px">
            <h3 style="margin:0">آخر طلبات البضاعة</h3>
            ${(state.requests || []).length ? (state.requests || []).slice(0, 8).map((r) => H`<div class="rpa-meta">#${num(r.no)} · ${r.status === 'requested' ? 'بانتظار موافقة المالك' : r.status === 'received' ? 'معتمد ومستلم' : 'مرفوض'} · ${r.items.map((x, idx) => H`${idx ? '، ' : ''}${x.name} (${num(x.qty)} ${x.unit})`)}</div>`) : R('<div class="rpa-meta">لا توجد طلبات.</div>')}
          </div>
        </div>`);
        body.querySelector('#reqStockBtn').onclick = () => openStockRequestModal(false);
        body.querySelector('#trRepBtn').onclick = () => openStockRequestModal(true);
        body.querySelector('#retCustBtn').onclick = () => openReturnModal('');
      } else if (activeTab === 'expenses') {
        const kinds = state.expenseKinds || [];
        const exps = state.expenses || [];
        setHtml(body, H`<div class="stack" style="gap:12px">
          <form id="repExpForm" class="card stack" style="gap:10px;max-width:540px">
            <h3 style="margin:0">تسجيل مصروف طريق</h3>
            <div class="grid2" style="gap:8px">
              <label class="field">النوع<select name="kind">${kinds.map((k) => H`<option value="${k.key}">${k.label}</option>`)}</select></label>
              <label class="field">المبلغ (${cur()})<input name="amount" type="number" step="0.01" min="0.01" required></label>
            </div>
            <label class="field">ملاحظة / تفاصيل<input name="note" maxlength="200" placeholder="مثال: مواصلات أو مصروف طريق"></label>
            <button class="btn primary rpa-row-btn" type="submit">حفظ المصروف (يُخصم عند التسوية)</button>
          </form>
          <div class="card stack" style="gap:8px">
            <h3 style="margin:0">مصروفات الفترة الحالية (${R(money(m.expensesTotal))})</h3>
            ${exps.length ? exps.map((ex) => H`<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><span><b>${ex.kindLabel}</b> <span class="rpa-meta">${ex.note || ''}</span></span><span class="spacer"></span><b class="mono">${num(ex.amount)}</b></div>`) : R('<div class="rpa-meta">لا توجد مصروفات مسجلة في هذه الفترة.</div>')}
          </div>
        </div>`);
        body.querySelector('#repExpForm').onsubmit = async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try {
            await sendOrQueue('/api/rep/expenses', 'rep-expense', { kind: f.kind.value, amount: Number(f.amount.value), note: f.note.value.trim() }, 'تم حفظ المصروف أوفلاين');
            f.reset();
            toast('تم تسجيل مصروف الطريق');
            await loadData(selectedRepId); paint();
          } catch (err) { toast(err.message); }
        };
      } else if (activeTab === 'summary') {
        const sales = state.recentSales || [];
        const credits = state.creditRequests || [];
        setHtml(body, H`<div class="stack" style="gap:12px">
          <div class="grid2" style="gap:10px">
            <div class="kpi"><small>مبيعات اليوم (${num(m.invoicesCount)} فاتورة)</small><b class="mono">${R(money(m.salesTotal))}</b></div>
            <div class="kpi"><small>التحصيل النقدي الفعلي</small><b class="mono">${R(money(m.actualCashCollected))}</b></div>
            <div class="kpi"><small>مصروفات الطريق</small><b class="mono">${R(money(m.expensesTotal))}</b></div>
            <div class="kpi"><small>الكاش المطلوب توريده</small><b class="mono">${R(money(m.expectedCash))}</b></div>
            <div class="kpi"><small>عمولتك المتوقعة (${num(m.commissionRate)}%)</small><b class="mono">${R(money(m.commissionDue))}</b></div>
            <div class="kpi"><small>رصيد الفروقات المرحلة</small><b class="mono">${R(money(rep.cashVarianceBalance || 0))}</b></div>
          </div>
          ${credits.length ? H`<div class="card stack" style="gap:6px">
            <h3 style="margin:0">طلبات البيع الآجل</h3>
            ${credits.slice(0, 10).map((cr) => H`<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line);gap:6px">
              <span><b>${cr.partyName || 'عميل'}</b> · <span class="mono">${num(cr.creditAmount)}</span> ${cur()}</span>
              <span class="spacer"></span>
              <span class="rpa-meta">${cr.status === 'pending' ? 'بانتظار الموافقة' : cr.status === 'approved' ? 'معتمد' : 'مرفوض'}</span>
            </div>`)}
          </div>` : ''}
          <div class="card stack" style="gap:8px">
            <h3 style="margin:0">آخر فواتيرك</h3>
            ${sales.length ? sales.slice(0, 15).map((s) => H`<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line);gap:6px">
              <div><b>#${num(s.no)}</b> <span class="rpa-meta">${s.customer || 'نقدي'} · ${num(s.total)} ${cur()}</span></div>
              <span class="spacer"></span>
              <button class="btn xs" type="button" data-reprint="${s.id}">طباعة / واتساب</button>
            </div>`) : R('<div class="rpa-meta">لا توجد فواتير بعد.</div>')}
          </div>
          <div class="card row" style="align-items:center;gap:8px;flex-wrap:wrap">
            <span class="small muted">الجهاز: ${rep.boundDeviceLabel || 'متصفح / غير مربوط'}</span>
            <span class="spacer"></span>
            <button class="btn sm" type="button" id="pairDeviceBtn">ربط جهاز بـ QR</button>
          </div>
        </div>`);
        body.querySelectorAll('[data-reprint]').forEach((b) => (b.onclick = () => {
          const s = sales.find((x) => x.id === b.dataset.reprint);
          const c = custs.find((x) => x.name === s?.customer);
          if (s) showPostSaleDialog(s, rep, c?.phone || '');
        }));
        body.querySelector('#pairDeviceBtn').onclick = () => openPairingDialog(async () => { await loadData(selectedRepId); paint(); });
      }
    }

    const ok = await loadData();
    if (ok) paint();
  };
})();
