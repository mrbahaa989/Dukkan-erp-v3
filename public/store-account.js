/* Dukkan Storefront — Customer Account Modal (orders, addresses, profile, deletion) */
(function () {
  'use strict';

  function createStoreAccount(ctx) {
    const {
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
    } = ctx;
    const H = window.safeHtml;
    const setHtml = window.DK_SAFE.setHtml;

    async function loadAccountMe() {
      try {
        const res = await fetch('/api/public/account/session');
        if (!res.ok) {
          state.account = null;
          applyAccountDefaults();
          return;
        }
        const d = await res.json().catch(() => ({}));
        state.account = d.ok && d.authenticated ? d.account : null;
        applyAccountDefaults();
      } catch {
        state.account = null;
        applyAccountDefaults();
      }
    }

    function openAccountModal() {
      $('#accountModal').classList.add('open');
      renderAccountModal();
    }

    function closeAccountModal() {
      $('#accountModal').classList.remove('open');
    }

    function renderAccountAuthView() {
      const body = $('#acctBody');
      const isReg = state.authMode === 'register';
      setHtml(
        body,
        H`
        <div class="acct-tabs" role="tablist">
          <button type="button" class="acct-tab${!isReg ? ' active' : ''}" id="tabLogin">${t('acctLoginTab')}</button>
          <button type="button" class="acct-tab${isReg ? ' active' : ''}" id="tabReg">${t('acctRegTab')}</button>
        </div>
        <form id="acctAuthForm" style="display:grid;gap:10px">
          ${isReg ? H`<div class="field"><label for="acctName">${t('storeNameLabel')}</label><input class="input" id="acctName" required maxlength="100" placeholder="${t('storeNamePh')}"></div>` : ''}
          <div class="field">
            <label for="acctId">${isReg ? t('storePhoneLabel') : t('acctIdentifierLabel')}</label>
            <input class="input" id="acctId" required maxlength="120" placeholder="${isReg ? '01XXXXXXXXX' : '01XXXXXXXXX / email'}">
          </div>
          ${isReg ? H`<div class="field"><label for="acctEmail">${t('acctEmailLabel')}</label><input class="input" id="acctEmail" type="email" maxlength="120" placeholder="you@example.com"></div>` : ''}
          <div class="field">
            <label for="acctPass">${t('acctPasswordLabel')}${isReg ? H` <span style="font-size:12px;color:var(--muted)">(${t('acctPasswordHint')})</span>` : ''}</label>
            <input class="input" id="acctPass" type="password" required minlength="${isReg ? 6 : 1}">
          </div>
          <div class="msg-inline" id="acctAuthMsg"></div>
          <button class="btn btn-primary btn-full" type="submit" id="acctAuthSubmit">${isReg ? t('acctRegBtn') : t('acctLoginBtn')}</button>
        </form>`
      );
      $('#tabLogin').onclick = () => {
        state.authMode = 'login';
        renderAccountAuthView();
      };
      $('#tabReg').onclick = () => {
        state.authMode = 'register';
        renderAccountAuthView();
      };
      $('#acctAuthForm').onsubmit = async (e) => {
        e.preventDefault();
        const msg = $('#acctAuthMsg');
        hideInline(msg);
        const btn = $('#acctAuthSubmit');
        btn.disabled = true;
        try {
          const endpoint = isReg ? '/api/public/account/register' : '/api/public/account/login';
          const idVal = ($('#acctId').value || '').trim();
          const payload = isReg
            ? {
                name: ($('#acctName').value || '').trim(),
                phone: idVal,
                email: ($('#acctEmail').value || '').trim(),
                password: $('#acctPass').value,
              }
            : { phone: idVal, identifier: idVal, password: $('#acctPass').value };
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const d = await res.json().catch(() => ({}));
          if (!res.ok || !d.ok) {
            showInline(msg, d.error || t('errorGeneric'), 'err');
            return;
          }
          state.account = d.account;
          state.acctTab = 'orders';
          applyAccountDefaults();
          renderAccountModal();
        } catch {
          showInline(msg, t('offlineErr'), 'err');
        } finally {
          btn.disabled = false;
        }
      };
    }

    async function renderAccountOrdersTab(container) {
      setHtml(container, H`<div class="notice">${t('loading')}</div>`);
      try {
        const res = await fetch('/api/public/account/orders');
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          setHtml(container, H`<div class="notice">${d.error || t('errorGeneric')}</div>`);
          return;
        }
        const list = d.orders || [];
        if (!list.length) {
          setHtml(container, H`<div class="notice">${t('acctNoOrders')}</div>`);
          return;
        }
        setHtml(
          container,
          H`${list.map((o) => {
            const pm = String(o.paymentMethod || 'cod');
            const ps = String(o.paymentStatus || (pm === 'cod' ? 'cod' : 'pending_verification'));
            const stLbl = t('status_' + String(o.status || 'new').toLowerCase(), o.status);
            const safeTrack = o.trackingUrl && window.safeUrl ? window.safeUrl(o.trackingUrl) : '';
            return H`<div class="acct-card">
              <div class="acct-card-head">
                <strong class="num">#${o.no} · <span class="mono">${o.trackingCode}</span></strong>
                <span class="status-badge">${stLbl}</span>
              </div>
              <div class="acct-meta-line">
                <span class="num">${fmtDate(o.createdAt)}</span>
                <span>${t('payMethod_' + pm, pm)}</span>
                <span class="status-badge ${payStatusClass(ps)}">${t('payStatus_' + ps, ps)}</span>
              </div>
              <div style="font-size:13px;color:var(--muted)">${(o.items || []).map((i, idx) => H`${idx ? ' · ' : ''}${i.name} × ${fmt(i.qty)}`)}</div>
              <div class="acct-card-head">
                <strong class="num" style="color:var(--a-dark)">${fmt(o.total)} ${cur()}</strong>
                <div class="acct-actions">
                  ${safeTrack && safeTrack !== '#' ? H`<a class="btn btn-outline btn-sm" href="${safeTrack}">${t('acctTrackBtn')}</a>` : ''}
                  <button class="btn btn-primary btn-sm" type="button" data-reorder="${o.id}">${t('acctReorderBtn')}</button>
                </div>
              </div>
            </div>`;
          })}`
        );
        container.querySelectorAll('[data-reorder]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              const r = await fetch('/api/public/account/reorder', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ orderId: btn.dataset.reorder }),
              });
              const rd = await r.json().catch(() => ({}));
              if (!r.ok || !rd.ok) {
                showToast(rd.error || t('errorGeneric'));
                return;
              }
              for (const it of rd.items || []) {
                const ex = state.cart.find((c) => c.key === it.key);
                if (ex) {
                  ex.qty += it.qty;
                  ex.price = it.price;
                } else {
                  state.cart.push({
                    key: it.key,
                    productId: it.productId,
                    bundleId: it.bundleId,
                    isBundle: Boolean(it.isBundle),
                    name: it.name,
                    price: Number(it.price) || 0,
                    qty: Number(it.qty) || 1,
                  });
                }
              }
              revalidateCouponIfAny();
              updateCartUI();
              closeAccountModal();
              openCart();
              if (Array.isArray(rd.warnings) && rd.warnings.length) {
                showInline($('#orderMsg'), rd.warnings.join(' · '), 'err');
              } else {
                showToast(isEn() ? 'Order items added to cart' : 'تمت إعادة إضافة المنتجات للسلة');
              }
            } catch {
              showToast(t('offlineErr'));
            } finally {
              btn.disabled = false;
            }
          });
        });
      } catch {
        setHtml(container, H`<div class="notice">${t('offlineErr')}</div>`);
      }
    }

    function renderAccountAddressesTab(container) {
      const addrs = state.account?.addresses || [];
      const zones = state.catalog.deliveryZones || [];
      const listNodes = addrs.length
        ? addrs.map(
            (a) => H`<div class="acct-card">
            <div class="acct-card-head">
              <strong>${a.label}${a.isDefault ? H` <span class="status-badge ok">${t('acctAddrDefault')}</span>` : ''}</strong>
              <div class="acct-actions">
                <button class="btn btn-soft btn-sm" type="button" data-use-addr="${a.id}">${t('acctAddrUse')}</button>
                ${!a.isDefault ? H`<button class="btn btn-outline btn-sm" type="button" data-def-addr="${a.id}">${t('acctAddrSetDefault')}</button>` : ''}
                <button class="btn btn-outline btn-sm" type="button" data-del-addr="${a.id}">${t('delete')}</button>
              </div>
            </div>
            <div style="font-size:13.5px;color:var(--muted)">${a.address}</div>
          </div>`
          )
        : H`<div class="notice">${t('acctNoAddr')}</div>`;

      setHtml(
        container,
        H`${listNodes}
        <form id="addAddrForm" class="acct-card" style="gap:10px">
          <strong style="font-size:14.5px">${t('acctAddrAddBtn')}</strong>
          <div class="field"><label for="addrLbl">${t('acctAddrLabel')}</label><input class="input" id="addrLbl" maxlength="40" placeholder="${t('acctAddrLabelPh')}"></div>
          <div class="field"><label for="addrText">${t('acctAddrDetail')}</label><input class="input" id="addrText" required maxlength="240" placeholder="${t('storeAddressPh')}"></div>
          ${zones.length ? H`<div class="field"><label for="addrZone">${t('storeZoneLabel')}</label><select class="input" id="addrZone"><option value="">${t('storePickupOption')}</option>${zones.map((z) => H`<option value="${z.id}">${z.name}</option>`)}</select></div>` : ''}
          <label style="display:flex;align-items:center;gap:8px;font-size:13px"><input type="checkbox" id="addrDef"> <span>${t('acctAddrSetDefault')}</span></label>
          <div class="msg-inline" id="addrMsg"></div>
          <button class="btn btn-primary btn-sm" type="submit">${t('save')}</button>
        </form>`
      );

      container.querySelectorAll('[data-use-addr]').forEach((btn) => {
        btn.onclick = () => {
          const hit = addrs.find((a) => a.id === btn.dataset.useAddr);
          applyAddressToCheckout(hit);
          closeAccountModal();
          openCart();
        };
      });
      container.querySelectorAll('[data-def-addr]').forEach((btn) => {
        btn.onclick = async () => {
          const res = await fetch(`/api/public/account/addresses/${encodeURIComponent(btn.dataset.defAddr)}/default`, {
            method: 'PUT',
          });
          const d = await res.json().catch(() => ({}));
          if (res.ok && d.ok) {
            state.account.addresses = d.addresses;
            applyAccountDefaults();
            renderAccountAddressesTab(container);
          }
        };
      });
      container.querySelectorAll('[data-del-addr]').forEach((btn) => {
        btn.onclick = async () => {
          const res = await fetch(`/api/public/account/addresses/${encodeURIComponent(btn.dataset.delAddr)}`, {
            method: 'DELETE',
          });
          const d = await res.json().catch(() => ({}));
          if (res.ok && d.ok) {
            state.account.addresses = d.addresses;
            applyAccountDefaults();
            renderAccountAddressesTab(container);
          }
        };
      });
      $('#addAddrForm').onsubmit = async (e) => {
        e.preventDefault();
        const msg = $('#addrMsg');
        hideInline(msg);
        const res = await fetch('/api/public/account/addresses', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            label: ($('#addrLbl').value || '').trim(),
            address: ($('#addrText').value || '').trim(),
            zoneId: $('#addrZone')?.value || '',
            isDefault: Boolean($('#addrDef')?.checked),
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          showInline(msg, d.error || t('errorGeneric'), 'err');
          return;
        }
        state.account.addresses = d.addresses;
        applyAccountDefaults();
        renderAccountAddressesTab(container);
      };
    }

    function renderAccountProfileTab(container) {
      setHtml(
        container,
        H`
        <form id="acctProfForm" class="acct-card" style="gap:10px">
          <div class="field"><label for="profName">${t('storeNameLabel')}</label><input class="input" id="profName" required maxlength="100" value="${state.account.name || ''}"></div>
          <div class="field"><label for="profPhone">${t('storePhoneLabel')}</label><input class="input mono" id="profPhone" disabled value="${state.account.phone || ''}"></div>
          <div class="field"><label for="profEmail">${t('acctEmailLabel')}</label><input class="input" id="profEmail" type="email" maxlength="120" value="${state.account.email || ''}"></div>
          <div class="msg-inline" id="profMsg"></div>
          <button class="btn btn-primary btn-sm" type="submit">${t('save')}</button>
        </form>
        <button class="btn btn-outline btn-sm" type="button" id="acctLogoutBtn">${t('acctLogout')}</button>
        <form id="acctDelForm" class="acct-card" style="gap:8px;margin-top:10px;border-color:rgba(220,38,38,.3)">
          <strong style="font-size:13.5px;color:#b91c1c">${t('acctDeleteTitle', 'حذف الحساب نهائيًا')}</strong>
          <p style="margin:0;font-size:12px;color:var(--muted)">${t('acctDeleteHint', 'سيتم حذف بيانات الدخول والعناوين المحفوظة وإخفاء بياناتك الشخصية من الطلبات السابقة مع الاحتفاظ بسجلات الفواتير المحاسبية.')}</p>
          <input class="input" id="delAcctPass" type="password" required autocomplete="current-password" placeholder="${t('acctDeletePassPh', 'أدخل كلمة المرور للتأكيد')}">
          <div class="msg-inline" id="delAcctMsg"></div>
          <button class="btn btn-outline btn-sm" type="submit" style="color:#b91c1c;border-color:rgba(220,38,38,.45)">${t('acctDeleteBtn', 'تأكيد حذف الحساب')}</button>
        </form>`
      );
      $('#acctProfForm').onsubmit = async (e) => {
        e.preventDefault();
        const msg = $('#profMsg');
        hideInline(msg);
        const res = await fetch('/api/public/account/profile', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: ($('#profName').value || '').trim(),
            email: ($('#profEmail').value || '').trim(),
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          showInline(msg, d.error || t('errorGeneric'), 'err');
          return;
        }
        state.account = d.account;
        applyAccountDefaults();
        showInline(msg, t('acctProfileSaved'), 'ok');
      };
      $('#acctLogoutBtn').onclick = async () => {
        await fetch('/api/public/account/logout', { method: 'POST' });
        state.account = null;
        applyAccountDefaults();
        renderAccountModal();
      };
      $('#acctDelForm').onsubmit = async (e) => {
        e.preventDefault();
        const msg = $('#delAcctMsg');
        hideInline(msg);
        const pw = $('#delAcctPass').value;
        if (!pw) {
          showInline(msg, t('acctDeletePassPh', 'أدخل كلمة المرور للتأكيد'), 'err');
          return;
        }
        const res = await fetch('/api/public/account/delete', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: pw }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          showInline(msg, d.error || t('errorGeneric'), 'err');
          return;
        }
        state.account = null;
        applyAccountDefaults();
        renderAccountModal();
      };
    }

    function renderAccountModal() {
      if (!state.account) {
        $('#acctModalTitle').textContent = t('acctTitle');
        renderAccountAuthView();
        return;
      }
      $('#acctModalTitle').textContent = `${t('acctWelcome')}، ${state.account.name}`;
      const body = $('#acctBody');
      setHtml(
        body,
        H`
        <div class="acct-tabs" role="tablist">
          <button type="button" class="acct-tab${state.acctTab === 'orders' ? ' active' : ''}" data-atab="orders">${t('acctOrdersTab')}</button>
          <button type="button" class="acct-tab${state.acctTab === 'addresses' ? ' active' : ''}" data-atab="addresses">${t('acctAddrTab')}</button>
          <button type="button" class="acct-tab${state.acctTab === 'profile' ? ' active' : ''}" data-atab="profile">${t('acctProfileTab')}</button>
        </div>
        <div id="acctTabContent" style="display:grid;gap:10px"></div>`
      );
      body.querySelectorAll('[data-atab]').forEach((btn) => {
        btn.onclick = () => {
          state.acctTab = btn.dataset.atab;
          renderAccountModal();
        };
      });
      const content = $('#acctTabContent');
      if (state.acctTab === 'orders') renderAccountOrdersTab(content);
      else if (state.acctTab === 'addresses') renderAccountAddressesTab(content);
      else renderAccountProfileTab(content);
    }

    return { loadAccountMe, openAccountModal, closeAccountModal, renderAccountModal };
  }

  window.DKStoreAccount = { createStoreAccount };
})();
