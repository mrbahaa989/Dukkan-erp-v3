(() => {
  const $ = (s) => document.querySelector(s);
  const H = window.safeHtml;
  const R = window.rawHtml;
  const setHtml = window.DK_SAFE.setHtml;
  const i18n = window.DK_I18N;
  const t = (k, fb) => (i18n ? i18n.t(k, fb) : (fb || k));
  const isEn = () => i18n?.getLang() === 'en';
  const loc = () => (isEn() ? 'en-GB' : 'ar-EG-u-nu-latn');
  const fmt = (n) => Number(n || 0).toLocaleString(loc(), { maximumFractionDigits: 2 });
  const fmtDate = (iso) => {
    try { return new Date(iso).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' }); } catch { return String(iso || ''); }
  };

  const state = {
    catalog: { products: [], currency: 'جنيه', deliveryFee: 0, deliveryZones: [], paymentHint: '', paymobEnabled: false, phone: '', businessName: 'متجري' },
    bundles: [],
    category: '',
    cart: [], // { key, productId?, bundleId?, isBundle?, name, price, qty }
    coupon: null,
    zoneId: '',
    paymentMethod: 'cod',
    lastTrackUrl: '',
    qvProduct: null,
    qvQty: 1,
    toastTimer: null,
    account: null,
    acctTab: 'orders',
    authMode: 'login',
  };

  function showToast(text) {
    const el = $('#storeToast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function cur() {
    return state.catalog.currency || (isEn() ? 'EGP' : 'جنيه');
  }

  function waPhone() {
    let p = String(state.catalog.phone || '').replace(/\D/g, '');
    const dc = String(state.catalog.dialCode || '20').replace(/\D/g, '') || '20';
    if (p.startsWith('00')) p = p.slice(2);
    else if (p.startsWith('0')) p = dc + p.slice(1);
    else if (dc === '20' && p.length === 10 && p.startsWith('1')) p = '20' + p;
    else if ((dc === '966' || dc === '971') && p.length === 9 && p.startsWith('5')) p = dc + p;
    return p;
  }

  function waHref(msg) {
    const p = waPhone();
    if (!p) return '';
    return 'https://wa.me/' + p + '?text=' + encodeURIComponent(msg);
  }

  function showInline(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.className = 'msg-inline show ' + kind;
  }

  function hideInline(el) {
    if (!el) return;
    el.className = 'msg-inline';
  }

  function payStatusClass(st) {
    if (st === 'paid') return 'ok';
    if (st === 'failed') return 'err';
    if (st === 'pending_payment' || st === 'pending_verification') return 'warn';
    return '';
  }

  function cartSubtotal() {
    return Math.round(state.cart.reduce((s, x) => s + x.qty * x.price, 0) * 100) / 100;
  }

  function cartCount() {
    return state.cart.reduce((s, x) => s + x.qty, 0);
  }

  function cartSummary() {
    const subtotal = cartSubtotal();
    const discount = state.coupon ? Math.min(subtotal, Number(state.coupon.discount) || 0) : 0;
    const netBefore = Math.max(0, subtotal - discount);
    const zones = state.catalog.deliveryZones || [];
    const zone = state.zoneId ? zones.find((z) => z.id === state.zoneId) : null;
    let deliveryFee = 0;
    let etaMinutes = null;
    if (state.cart.length) {
      if (zone) {
        etaMinutes = zone.etaMinutes || 45;
        deliveryFee = zone.freeOver > 0 && netBefore >= zone.freeOver ? 0 : Math.max(0, Number(zone.fee) || 0);
      } else {
        deliveryFee = Math.max(0, Number(state.catalog.deliveryFee) || 0);
      }
    }
    const total = Math.max(0, Math.round((netBefore + deliveryFee) * 100) / 100);
    return { subtotal, discount, deliveryFee, etaMinutes, zoneName: zone?.name || '', total };
  }

  function cartMessageText(extra = '') {
    const sum = cartSummary();
    const lines = state.cart.map((x) => `${x.isBundle ? (isEn() ? '[Bundle] ' : '[باقة] ') : ''}${x.name} × ${x.qty} = ${fmt(x.qty * x.price)} ${cur()}`).join('\n');
    const parts = [
      isEn() ? `Hello ${state.catalog.businessName || ''}, I would like to confirm this order:` : `مرحبًا ${state.catalog.businessName || ''}، أريد تأكيد الطلب التالي:`,
      lines,
      `${t('storeSubtotal')}: ${fmt(sum.subtotal)} ${cur()}`,
    ];
    if (sum.discount > 0 && state.coupon) parts.push(`${t('storeDiscount')} (${state.coupon.code}): -${fmt(sum.discount)} ${cur()}`);
    if (sum.deliveryFee > 0) parts.push(`${t('storeDelivery')}: ${fmt(sum.deliveryFee)} ${cur()}`);
    parts.push(`${t('storeTotal')}: ${fmt(sum.total)} ${cur()}`);
    if (extra) parts.push(extra);
    return parts.join('\n');
  }

  function addProductToCart(p, qty = 1) {
    if (!p) return;
    const key = 'p:' + p.id;
    const ex = state.cart.find((c) => c.key === key);
    if (ex) ex.qty += qty;
    else state.cart.push({ key, productId: p.id, name: p.name, price: Number(p.price) || 0, qty });
    revalidateCouponIfAny();
    updateCartUI();
    showToast(isEn() ? `Added "${p.name}" to cart` : `تمت إضافة "${p.name}" للسلة`);
  }

  function openQuickView(p) {
    if (!p) return;
    state.qvProduct = p;
    state.qvQty = 1;
    $('#qvCat').textContent = p.category || (isEn() ? 'Product' : 'منتج');
    $('#qvName').textContent = p.name || '';
    $('#qvDesc').textContent = p.description || (isEn() ? 'Available for direct order via storefront or WhatsApp.' : 'منتج متوفر للطلب المباشر عبر المتجر أو واتساب.');
    $('#qvPrice').textContent = `${fmt(p.price)} ${cur()}`;
    $('#qvQty').textContent = '1';
    const meta = [];
    if (p.sku) meta.push(H`<span>SKU: <strong class="mono">${p.sku}</strong></span>`);
    if (p.unit) meta.push(H`<span>${isEn() ? 'Unit' : 'الوحدة'}: <strong>${p.unit}</strong></span>`);
    if (p.stock !== undefined) meta.push(H`<span class="num">${t('storeInStock')}: <strong>${fmt(p.stock)}</strong></span>`);
    setHtml($('#qvMeta'), H`${meta}`);
    const bagSvg = '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
    const safeImgUrl = p.imageUrl && window.safeUrl ? window.safeUrl(p.imageUrl) : p.imageUrl;
    setHtml(
      $('#qvPhoto'),
      safeImgUrl && safeImgUrl !== '#'
        ? H`<img src="${safeImgUrl}" alt="${p.name}" referrerpolicy="no-referrer">`
        : R(bagSvg)
    );
    const img = $('#qvPhoto img');
    if (img) img.addEventListener('error', () => { setHtml($('#qvPhoto'), R(bagSvg)); });
    const waUrl = waHref(isEn() ? `Hello, I want to ask about: ${p.name} (${fmt(p.price)} ${cur()})` : `مرحبًا، أريد الاستفسار عن المنتج: ${p.name}\nالسعر: ${fmt(p.price)} ${cur()}\nالكود: ${p.sku || '-'}`);
    const waBtn = $('#qvWaLink');
    if (waUrl) { waBtn.href = waUrl; waBtn.style.display = 'inline-flex'; } else { waBtn.style.display = 'none'; }
    $('#quickViewModal').classList.add('open');
  }

  function closeQuickView() {
    $('#quickViewModal').classList.remove('open');
    state.qvProduct = null;
  }

  function renderCatTabs() {
    const cats = [...new Set((state.catalog.products || []).map((p) => p.category).filter(Boolean))];
    const tabs = [{ val: '', label: t('all') }, ...cats.map((c) => ({ val: c, label: c }))];
    const box = $('#catTabs');
    window.DK_SAFE.setHtml(
      box,
      window.safeHtml`${tabs.map(
        (tab) =>
          window.safeHtml`<button type="button" role="tab" class="cat-tab${state.category === tab.val ? ' active' : ''}" data-cat="${tab.val}">${tab.label}</button>`
      )}`
    );
    box.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.category = btn.dataset.cat;
        renderCatTabs();
        renderProducts();
      });
    });
  }

  function renderBundles() {
    const sec = $('#bundlesSection');
    const grid = $('#bundlesGrid');
    const list = state.bundles || [];
    if (!list.length) { sec.style.display = 'none'; return; }
    sec.style.display = 'block';
    window.DK_SAFE.setHtml(
      grid,
      window.safeHtml`${list.map((b) => {
        const itemsNode = (b.items || []).map((i) => window.safeHtml`<li>${i.name} × ${fmt(i.qty)}</li>`);
        return window.safeHtml`<article class="bundle-card">
          <div class="bundle-top">
            <h3>${b.name}</h3>
            ${b.saving > 0 ? window.safeHtml`<span class="bundle-saving num">${t('storeSaveAmount')} ${fmt(b.saving)} ${cur()}</span>` : ''}
          </div>
          ${b.description ? window.safeHtml`<p style="margin:0;font-size:13px;color:var(--muted)">${b.description}</p>` : ''}
          ${itemsNode.length ? window.safeHtml`<ul class="bundle-items">${itemsNode}</ul>` : ''}
          <div class="bundle-price-row">
            <strong class="num">${fmt(b.price)} ${cur()}</strong>
            ${b.regularTotal > b.price ? window.safeHtml`<s class="num">${fmt(b.regularTotal)} ${cur()}</s>` : ''}
          </div>
          <button class="btn btn-primary btn-full" type="button" data-add-bundle="${b.id}">${t('storeAddBundle')}</button>
        </article>`;
      })}`
    );

    grid.querySelectorAll('[data-add-bundle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = state.bundles.find((x) => x.id === btn.dataset.addBundle);
        if (!b) return;
        const key = 'b:' + b.id;
        const ex = state.cart.find((c) => c.key === key);
        if (ex) ex.qty += 1;
        else state.cart.push({ key, bundleId: b.id, isBundle: true, name: b.name, price: Number(b.price) || 0, qty: 1 });
        revalidateCouponIfAny();
        updateCartUI();
        showToast(isEn() ? `Added bundle "${b.name}" to cart` : `تمت إضافة باقة "${b.name}" للسلة`);
      });
    });
  }

  function renderProducts() {
    const q = ($('#q')?.value || '').trim().toLowerCase();
    const ps = (state.catalog.products || []).filter((p) => {
      const catOk = !state.category || p.category === state.category;
      const qOk = !q || `${p.name} ${p.sku || ''} ${p.category || ''} ${p.description || ''}`.toLowerCase().includes(q);
      return catOk && qOk;
    });

    const title = $('#prodSecTitle');
    if (title) title.textContent = `${state.category ? state.category : t('storeAllProducts')} (${fmt(ps.length)})`;

    const grid = $('#grid');
    const bagSmall = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
    setHtml(
      grid,
      H`${ps.map((p) => {
        const waUrl = waHref(isEn() ? `Hello, I want to ask about: ${p.name} (${fmt(p.price)} ${cur()})` : `مرحبًا، أريد الاستفسار عن المنتج: ${p.name}\nالسعر: ${fmt(p.price)} ${cur()}\nالكود: ${p.sku || '-'}`);
        const imgSrc = p.imageUrl && window.safeUrl ? window.safeUrl(p.imageUrl) : p.imageUrl;
        const photo =
          imgSrc && imgSrc !== '#'
            ? H`<img src="${imgSrc}" alt="${p.name}" loading="lazy" referrerpolicy="no-referrer" data-fallback-img="1">`
            : R(bagSmall);
        const waSafe = waUrl && window.safeUrl ? window.safeUrl(waUrl) : waUrl;
        return H`<article class="prod-card">
          <div class="prod-photo" data-qv-prod="${p.id}">${photo}</div>
          <div class="prod-body">
            <div class="prod-cat">${p.category || ''}</div>
            <div class="prod-name" data-qv-prod="${p.id}">${p.name}</div>
            ${p.description ? H`<div class="prod-desc">${p.description}</div>` : ''}
            <div class="prod-price num">${fmt(p.price)} ${cur()}${p.originalPrice ? H` <s style="font-size:12px;color:var(--muted);font-weight:500">${fmt(p.originalPrice)}</s> <span class="status-badge ok">${t('storeClearance')} -${fmt(p.clearancePercent)}%</span>` : ''}</div>
            ${p.stock !== undefined ? H`<div class="prod-stock num">${Number(p.stock) <= 0 ? (isEn() ? 'Out of stock' : 'نفدت الكمية مؤقتًا') : `${t('storeInStock')}: ${fmt(p.stock)} ${p.unit || ''}`}</div>` : ''}
            <div class="prod-actions">
              ${p.stock !== undefined && Number(p.stock) <= 0 && !state.catalog.allowNegative
                ? H`<button class="btn btn-sm" type="button" disabled>${isEn() ? 'Out of stock' : 'نفد المخزون'}</button>`
                : H`<button class="btn btn-primary btn-sm" type="button" data-add-prod="${p.id}">${t('storeAddToCart')}</button>`}
              ${waSafe && waSafe !== '#' ? H`<a class="btn btn-soft btn-sm" href="${waSafe}" target="_blank" rel="noopener noreferrer">${t('storeWhatsapp')}</a>` : ''}
            </div>
          </div>
        </article>`;
      })}`
    );

    grid.querySelectorAll('img[data-fallback-img]').forEach((img) => {
      img.addEventListener('error', () => {
        const parent = img.parentElement;
        if (parent) setHtml(parent, R(bagSmall));
      });
    });

    grid.querySelectorAll('[data-qv-prod]').forEach((el) => {
      el.addEventListener('click', () => {
        const p = state.catalog.products.find((x) => x.id === el.dataset.qvProd);
        if (p) openQuickView(p);
      });
    });

    grid.querySelectorAll('[data-add-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = state.catalog.products.find((x) => x.id === btn.dataset.addProd);
        addProductToCart(p, 1);
      });
    });

    const status = $('#status');
    status.style.display = ps.length ? 'none' : 'block';
    status.textContent = state.catalog.products.length
      ? (isEn() ? 'No matching products found.' : 'لا توجد منتجات مطابقة للبحث.')
      : (isEn() ? 'No published products yet.' : 'لا توجد منتجات منشورة حاليًا.');
  }

  async function revalidateCouponIfAny() {
    if (!state.coupon || !state.coupon.code) return;
    const sub = cartSubtotal();
    if (sub <= 0) {
      state.coupon = null;
      hideInline($('#couponMsg'));
      updateCartUI();
      return;
    }
    try {
      const res = await fetch('/api/public/coupon', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: state.coupon.code, subtotal: sub }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.valid) {
        state.coupon = { code: d.code, discount: d.discount, title: d.title };
        showInline($('#couponMsg'), `${d.code}: −${fmt(d.discount)} ${cur()}`, 'ok');
      } else {
        state.coupon = null;
        showInline($('#couponMsg'), d.error || t('errorGeneric'), 'err');
      }
      updateCartUI();
    } catch { /* keep silently */ }
  }

  function refreshPayUI() {
    const pmSel = $('#custPayMethod');
    if (!pmSel) return;
    state.paymentMethod = pmSel.value || 'cod';
    const needsRef = state.paymentMethod === 'instapay' || state.paymentMethod === 'wallet';
    const payRefField = $('#payRefField');
    const payHintBox = $('#payHintBox');
    const submitBtn = $('#submitOrderBtn');
    if (payRefField) payRefField.style.display = needsRef ? 'grid' : 'none';
    if (payHintBox) {
      if (needsRef) {
        const hint = state.catalog.paymentHint || t('storePayRefHint');
        payHintBox.textContent = hint;
        payHintBox.style.display = 'block';
      } else {
        payHintBox.style.display = 'none';
      }
    }
    if (submitBtn) {
      submitBtn.textContent = state.paymentMethod === 'paymob' ? t('storeSubmitPaymob') : t('storeSubmitOrder');
    }
  }

  function syncSavedAddressPicker() {
    const field = $('#savedAddrField');
    const sel = $('#savedAddrSel');
    if (!field || !sel) return;
    const addrs = state.account?.addresses || [];
    if (!state.account || !addrs.length) {
      field.style.display = 'none';
      return;
    }
    window.DK_SAFE.setHtml(
      sel,
      window.safeHtml`<option value="">${t('storeNoSavedAddr')}</option>${addrs.map(
        (a) =>
          window.safeHtml`<option value="${a.id}">${a.label} — ${String(a.address || '').slice(0, 48)}${a.isDefault ? ` (${t('acctAddrDefault')})` : ''}</option>`
      )}`
    );
    field.style.display = 'grid';
  }

  function applyAddressToCheckout(addr) {
    if (!addr) return;
    if (state.account?.name && !$('#custName').value) $('#custName').value = state.account.name;
    if (state.account?.phone && !$('#custPhone').value) $('#custPhone').value = state.account.phone;
    $('#custAddress').value = addr.address || '';
    if (addr.zoneId && $('#custZone')) {
      const hasOpt = [...$('#custZone').options].some((o) => o.value === addr.zoneId);
      if (hasOpt) {
        $('#custZone').value = addr.zoneId;
        state.zoneId = addr.zoneId;
        updateCartUI();
      }
    }
  }

  function applyAccountDefaults() {
    const btn = $('#openAccountBtn');
    if (btn) {
      btn.textContent = state.account ? state.account.name.split(' ')[0] : t('storeNavAccount');
    }
    if (state.account) {
      if (!$('#custName').value) $('#custName').value = state.account.name || '';
      if (!$('#custPhone').value) $('#custPhone').value = state.account.phone || '';
      const def = (state.account.addresses || []).find((a) => a.isDefault) || (state.account.addresses || [])[0];
      if (def && !$('#custAddress').value) applyAddressToCheckout(def);
    }
    syncSavedAddressPicker();
  }

  function updateCartUI() {
    const count = cartCount();
    const sum = cartSummary();
    $('#cartcount').textContent = isEn() ? `${fmt(count)} ${count === 1 ? 'item' : 'items'}` : `${fmt(count)} ${count === 1 ? 'منتج' : 'منتجات'}`;
    $('#carttotal').textContent = `${fmt(sum.total)} ${cur()}`;
    $('#cartbar').classList.toggle('show', count > 0);

    const listEl = $('#cartItems');
    if (!state.cart.length) {
      window.DK_SAFE.setHtml(listEl, window.safeHtml`<div class="notice">${t('storeCartEmpty')}</div>`);
    } else {
      window.DK_SAFE.setHtml(
        listEl,
        window.safeHtml`${state.cart.map(
          (x) => window.safeHtml`<div class="cart-item">
          <div class="cart-item-meta">
            <div class="cart-item-name">${x.isBundle ? (isEn() ? 'Bundle: ' : 'باقة: ') : ''}${x.name}</div>
            <div class="cart-item-sub num">${fmt(x.price)} × ${fmt(x.qty)} = ${fmt(x.price * x.qty)} ${cur()}</div>
          </div>
          <div class="qty-ctrl">
            <button class="qty-btn" type="button" data-dec="${x.key}" aria-label="Decrease">−</button>
            <strong class="num" style="min-width:20px;text-align:center">${fmt(x.qty)}</strong>
            <button class="qty-btn" type="button" data-inc="${x.key}" aria-label="Increase">+</button>
          </div>
        </div>`
        )}`
      );
      listEl.querySelectorAll('[data-inc]').forEach((b) =>
        b.addEventListener('click', () => {
          const item = state.cart.find((c) => c.key === b.dataset.inc);
          if (item) { item.qty += 1; revalidateCouponIfAny(); updateCartUI(); }
        })
      );
      listEl.querySelectorAll('[data-dec]').forEach((b) =>
        b.addEventListener('click', () => {
          const idx = state.cart.findIndex((c) => c.key === b.dataset.dec);
          if (idx === -1) return;
          if (state.cart[idx].qty > 1) state.cart[idx].qty -= 1;
          else state.cart.splice(idx, 1);
          revalidateCouponIfAny();
          updateCartUI();
        })
      );
    }

    const rows = [H`<div class="sum-row"><span>${t('storeSubtotal')}</span><span class="num">${fmt(sum.subtotal)} ${cur()}</span></div>`];
    if (sum.discount > 0 && state.coupon) {
      rows.push(H`<div class="sum-row" style="color:var(--a-dark)"><span>${t('storeDiscount')} (${state.coupon.code})</span><span class="num">−${fmt(sum.discount)} ${cur()}</span></div>`);
    }
    if (sum.deliveryFee > 0) {
      rows.push(H`<div class="sum-row"><span>${t('storeDelivery')}${sum.zoneName ? ` (${sum.zoneName})` : ''}</span><span class="num">${fmt(sum.deliveryFee)} ${cur()}</span></div>`);
    } else if (sum.zoneName && state.cart.length) {
      rows.push(H`<div class="sum-row" style="color:var(--a-dark)"><span>${t('storeDelivery')} (${sum.zoneName})</span><span>${t('storeDeliveryFree')}</span></div>`);
    }
    rows.push(H`<div class="sum-row total"><span>${t('storeTotal')}</span><span class="num">${fmt(sum.total)} ${cur()}</span></div>`);
    setHtml($('#sumRows'), H`${rows}`);

    const waLink = $('#waOrderLink');
    const href = state.cart.length ? waHref(cartMessageText()) : '';
    if (href) { waLink.href = href; waLink.style.display = 'inline-flex'; } else { waLink.style.display = 'none'; }

    $('#submitOrderBtn').disabled = !state.cart.length;
    refreshPayUI();
  }

  function openCart() {
    $('#cartBackdrop').classList.add('open');
    $('#cartBackdrop').setAttribute('aria-hidden', 'false');
    updateCartUI();
  }

  function closeCart() {
    $('#cartBackdrop').classList.remove('open');
    $('#cartBackdrop').setAttribute('aria-hidden', 'true');
  }

  // ---------- Customer Account Modal (delegated to store-account.js) ----------
  const { loadAccountMe, openAccountModal, closeAccountModal, renderAccountModal } =
    window.DKStoreAccount.createStoreAccount({
      $,
      t,
      isEn,
      fmt,
      fmtDate,
      cur,
      state,
      showToast,
      showInline,
      hideInline,
      payStatusClass,
      applyAccountDefaults,
      applyAddressToCheckout,
      revalidateCouponIfAny,
      updateCartUI,
      openCart,
    });

  // ---------- Wire UI events ----------
  $('#q').addEventListener('input', renderProducts);
  $('#openCartBtn').addEventListener('click', openCart);
  $('#closeCartBtn').addEventListener('click', closeCart);
  $('#cartBackdrop').addEventListener('click', (e) => { if (e.target === $('#cartBackdrop')) closeCart(); });

  $('#openAccountBtn')?.addEventListener('click', openAccountModal);
  $('#closeAccountBtn')?.addEventListener('click', closeAccountModal);
  $('#accountModal')?.addEventListener('click', (e) => { if (e.target === $('#accountModal')) closeAccountModal(); });

  $('#savedAddrSel')?.addEventListener('change', (e) => {
    const id = e.target.value;
    const hit = (state.account?.addresses || []).find((a) => a.id === id);
    if (hit) applyAddressToCheckout(hit);
  });

  $('#langToggleBtn')?.addEventListener('click', () => i18n?.toggleLang());
  window.addEventListener('dk:langchange', () => {
    renderCatTabs();
    renderBundles();
    renderProducts();
    updateCartUI();
    applyAccountDefaults();
    if ($('#accountModal').classList.contains('open')) renderAccountModal();
  });

  $('#applyCouponBtn').addEventListener('click', async () => {
    const code = ($('#couponInput').value || '').trim();
    if (!code) { showInline($('#couponMsg'), isEn() ? 'Enter a coupon code first.' : 'أدخل كود الكوبون أولًا.', 'err'); return; }
    if (!state.cart.length) { showInline($('#couponMsg'), isEn() ? 'Add an item to your cart first.' : 'أضف منتجًا للسلة قبل تطبيق الكوبون.', 'err'); return; }
    try {
      const res = await fetch('/api/public/coupon', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, subtotal: cartSubtotal() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.valid) {
        state.coupon = null;
        showInline($('#couponMsg'), d.error || t('errorGeneric'), 'err');
      } else {
        state.coupon = { code: d.code, discount: d.discount, title: d.title };
        showInline($('#couponMsg'), `${d.code}: −${fmt(d.discount)} ${cur()}`, 'ok');
      }
      updateCartUI();
    } catch {
      showInline($('#couponMsg'), t('offlineErr'), 'err');
    }
  });

  $('#submitOrderBtn').addEventListener('click', async () => {
    if (!state.cart.length) return;
    const customerName = ($('#custName').value || '').trim();
    const phone = ($('#custPhone').value || '').trim();
    const address = ($('#custAddress').value || '').trim();
    const note = ($('#custNote').value || '').trim();
    const msgEl = $('#orderMsg');

    if (!customerName || phone.replace(/\D/g, '').length < 7) {
      showInline(msgEl, isEn() ? 'Please enter your full name and a valid phone number.' : 'يرجى إدخال الاسم الكامل ورقم هاتف صحيح.', 'err');
      return;
    }

    const btn = $('#submitOrderBtn');
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = isEn() ? 'Placing order...' : 'جاري تسجيل الطلب...';
    hideInline(msgEl);

    try {
      const isPaymob = state.paymentMethod === 'paymob';
      const payload = {
        customerName,
        phone,
        address,
        note,
        zoneId: state.zoneId || undefined,
        paymentMethod: state.paymentMethod || 'cod',
        paymentRef: ($('#custPayRef')?.value || '').trim(),
        couponCode: state.coupon?.code || '',
        items: state.cart.map((x) => (x.isBundle ? { bundleId: x.bundleId, qty: x.qty } : { productId: x.productId, qty: x.qty })),
      };
      const endpoint = isPaymob ? '/api/public/order/paymob' : '/api/public/order';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) {
        showInline(msgEl, d.error || t('errorGeneric'), 'err');
        return;
      }

      if (isPaymob && d.checkoutUrl) {
        state.cart = [];
        state.coupon = null;
        window.location.href = d.checkoutUrl;
        return;
      }

      const fullTrackUrl = new URL(d.trackingUrl, window.location.origin).toString();
      state.lastTrackUrl = fullTrackUrl;
      const waConf = waHref(
        cartMessageText(`${t('trackOrderNo')}: #${d.orderNo}\n${t('trackCodeLabel')}: ${d.trackingCode}\n${customerName} · ${phone}${address ? `\n${address}` : ''}\n${fullTrackUrl}`)
      );

      $('#confNo').textContent = '#' + d.orderNo;
      $('#confCode').textContent = d.trackingCode;
      $('#confTotal').textContent = `${t('storeTotal')}: ${fmt(d.total)} ${cur()}`;
      $('#confTrackLink').href = d.trackingUrl;
      hideInline($('#copyMsg'));

      const confWa = $('#confWaLink');
      if (waConf) { confWa.href = waConf; confWa.style.display = 'inline-flex'; } else { confWa.style.display = 'none'; }

      state.cart = [];
      state.coupon = null;
      $('#couponInput').value = '';
      hideInline($('#couponMsg'));
      updateCartUI();
      closeCart();
      $('#confirmModal').classList.add('open');
    } catch {
      showInline(msgEl, t('offlineErr'), 'err');
    } finally {
      btn.disabled = !state.cart.length;
      btn.textContent = prev;
    }
  });

  $('#copyTrackBtn').addEventListener('click', async () => {
    if (!state.lastTrackUrl) return;
    try {
      await navigator.clipboard.writeText(state.lastTrackUrl);
      showInline($('#copyMsg'), t('copied'), 'ok');
    } catch {
      showInline($('#copyMsg'), state.lastTrackUrl, 'ok');
    }
  });

  $('#closeConfirmBtn').addEventListener('click', () => { $('#confirmModal').classList.remove('open'); });
  $('#qvCloseBtn').addEventListener('click', closeQuickView);
  $('#quickViewModal').addEventListener('click', (e) => { if (e.target === $('#quickViewModal')) closeQuickView(); });
  $('#qvInc').addEventListener('click', () => { state.qvQty = Math.min(99, state.qvQty + 1); $('#qvQty').textContent = fmt(state.qvQty); });
  $('#qvDec').addEventListener('click', () => { state.qvQty = Math.max(1, state.qvQty - 1); $('#qvQty').textContent = fmt(state.qvQty); });
  $('#qvAddBtn').addEventListener('click', () => { if (!state.qvProduct) return; addProductToCart(state.qvProduct, state.qvQty); closeQuickView(); });

  // Boot: load catalog, bundles, and active customer session
  Promise.all([
    fetch('/api/public/catalog').then((r) => r.json()),
    fetch('/api/public/bundles').then((r) => r.json()).catch(() => ({ bundles: [] })),
    loadAccountMe(),
  ])
    .then(([cat, bData]) => {
      state.catalog = cat || state.catalog;
      state.bundles = Array.isArray(bData?.bundles) ? bData.bundles : [];
      if (cat.brandColor && /^#[0-9a-fA-F]{6}$/.test(cat.brandColor)) {
        document.documentElement.style.setProperty('--a', cat.brandColor);
      }
      const safeBrandLogo = cat.brandLogo && window.safeUrl ? window.safeUrl(cat.brandLogo) : cat.brandLogo;
      if (safeBrandLogo && safeBrandLogo !== '#') {
        $('#logo').src = safeBrandLogo;
        $('#logo').style.display = 'block';
        setHtml($('#navLogo'), H`<img src="${safeBrandLogo}" alt="${cat.businessName || ''}" referrerpolicy="no-referrer">`);
      } else {
        $('#navLogo').textContent = (cat.businessName || 'د').trim().charAt(0) || 'د';
      }
      $('#navBrand').textContent = cat.businessName || 'متجري';
      $('#brand').textContent = cat.businessName || 'متجري';
      $('#title').textContent = cat.title || t('storeDefaultTitle');
      $('#desc').textContent = cat.description || t('storeDefaultDesc');
      $('#bizfoot').textContent = cat.businessName || 'دكان';
      document.title = `${cat.businessName || 'Dukkan'} — ${t('storeDefaultTitle')}`;

      const chips = [];
      const zones = Array.isArray(cat.deliveryZones) ? cat.deliveryZones : [];
      if (zones.length) chips.push(window.safeHtml`<span class="hero-chip num">${isEn() ? `Delivery to ${fmt(zones.length)} zones` : `توصيل لـ ${fmt(zones.length)} مناطق`}</span>`);
      else if (Number(cat.deliveryFee) > 0) chips.push(window.safeHtml`<span class="hero-chip num">${t('storeDelivery')}: ${fmt(cat.deliveryFee)} ${cur()}</span>`);
      else chips.push(window.safeHtml`<span class="hero-chip">${isEn() ? 'Store pickup or fast delivery' : 'استلام من المحل أو توصيل سريع'}</span>`);
      if (state.bundles.length) chips.push(window.safeHtml`<span class="hero-chip num">${fmt(state.bundles.length)} ${isEn() ? 'bundles' : 'باقات توفير'}</span>`);
      window.DK_SAFE.setHtml($('#heroMeta'), window.safeHtml`${chips}`);
      const zoneField = $('#zoneField');
      const zoneSel = $('#custZone');
      const zoneHint = $('#zoneHint');
      if (zoneField && zoneSel && zones.length) {
        window.DK_SAFE.setHtml(
          zoneSel,
          window.safeHtml`<option value="">${t('storePickupOption')}</option>${zones.map(
            (z) =>
              window.safeHtml`<option value="${z.id}">${z.name} — ${fmt(z.fee)} ${cur()} (~${z.etaMinutes} ${t('trackMinutes')})</option>`
          )}`
        );
        zoneSel.addEventListener('change', () => {
          state.zoneId = zoneSel.value;
          const z = zones.find((x) => x.id === state.zoneId);
          if (z) showInline(zoneHint, `~${z.etaMinutes} ${t('trackMinutes')}${z.freeOver > 0 ? ` · ${t('storeDeliveryFree')} > ${fmt(z.freeOver)} ${cur()}` : ''}`, 'ok');
          else hideInline(zoneHint);
          updateCartUI();
        });
        zoneField.style.display = 'grid';
      }

      const pmSel = $('#custPayMethod');
      if (pmSel) {
        const isGcc = ['SA', 'AE', 'KW', 'QA', 'BH', 'OM'].includes(cat.country || '');
        if (isGcc) {
          const ipOpt = pmSel.querySelector('option[value="instapay"]');
          if (ipOpt) ipOpt.textContent = isEn() ? 'Bank Transfer / STC Pay' : 'تحويل بنكي / STC Pay';
        }
        if (cat.paymobEnabled && !pmSel.querySelector('option[value="paymob"]')) {
          const opt = document.createElement('option');
          opt.value = 'paymob';
          opt.setAttribute('data-i18n', 'storePayPaymob');
          opt.textContent = t('storePayPaymob');
          pmSel.appendChild(opt);
        }
        pmSel.addEventListener('change', refreshPayUI);
        refreshPayUI();
      }

      applyAccountDefaults();
      renderCatTabs();
      renderBundles();
      renderProducts();
      updateCartUI();
    })
    .catch(() => {
      $('#status').textContent = t('offlineErr');
    });
})();
