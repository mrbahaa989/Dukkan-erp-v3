/* Dukkan HQ — Unified Fleet Command Console & SaaS Admin Portal.
 * Manages both self-hosted sold customer copies (via HQ heartbeats) and hosted SaaS tenants.
 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const H = window.safeHtml;
  const R = window.rawHtml;
  const setHtml = window.DK_SAFE.setHtml;
  const safeUrl = (u) => (window.safeUrl ? window.safeUrl(u) : u);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v || 0).toLocaleString('en-US');
  const money = (v, cur = 'ج.م') => `${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;

  const METHOD_LABELS = {
    instapay: 'إنستاباي (InstaPay)',
    vodafone_cash: 'فودافون كاش / محفظة',
    bank: 'تحويل بنكي',
    manual: 'تحويل يدوي',
  };
  const PLAN_LABELS = {
    trial: 'تجريبية',
    starter: 'البداية الذكية (1,200 ج)',
    pro: 'احترافي قديم (599 ج)',
    business: 'أعمال قديم (1,800 ج)',
    scale: 'النمو والسلاسل (4,500 ج)',
    enterprise: 'المؤسسات (15,000 ج)',
  };
  const DEPLOY_LABELS = {
    desktop: 'جهاز محل (EXE/محلي)',
    local: 'شبكة محلية',
    vps: 'سيرفر خاص (VPS)',
    cloud: 'سحابي',
  };

  let activeTab = 'fleet';
  let fleetFilter = 'all';
  let fleetQuery = '';
  let manualQuery = '';
  let lastIssuedKey = null;
  let cachedSaas = null;
  let cachedHq = null;
  let cachedLicenses = { serverSigningEnabled: false, licenses: [] };

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
  }

  async function api(url, { method = 'GET', body } = {}) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data.error || `HTTP ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  function showDialog(html, wide = false) {
    const d = document.createElement('dialog');
    if (wide) d.className = 'wide';
    setHtml(d, typeof html === 'string' ? R(html) : html);
    document.body.appendChild(d);
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-close]')) d.close();
    });
    d.showModal();
    return d;
  }

  async function copyText(text, okMsg = 'تم النسخ') {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      toast('حدد النص وانسخه يدويًا');
    }
  }

  function relTime(iso) {
    if (!iso) return 'لم يتصل بعد';
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms) || ms < 0) return 'الآن';
    const m = Math.floor(ms / 60000);
    if (m < 1) return 'الآن';
    if (m < 60) return `منذ ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `منذ ${h} س`;
    return `منذ ${Math.floor(h / 24)} ي`;
  }

  function fmtBytes(bytes) {
    const b = Number(bytes || 0);
    if (!b) return '—';
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  function healthText(inst) {
    if (inst.status === 'killed') return '<span class="status-txt bad">موقوف فورًا</span>';
    if (inst.status === 'suspended') return '<span class="status-txt bad">موقوف</span>';
    if (inst.status === 'read_only') return '<span class="status-txt warn">قراءة فقط</span>';
    if (inst.isExpired) return '<span class="status-txt bad">اشتراك منتهي</span>';
    if (inst.hasErrors) return `<span class="status-txt bad">أعطال (${num(inst.openErrors)})</span>`;
    if (inst.isOnline) return '<span class="status-txt good">أونلاين</span>';
    if (inst.isStale) return '<span class="status-txt warn">متأخر (+24س)</span>';
    if (inst.lastSeenAt) return '<span class="status-txt muted">أوفلاين</span>';
    return '<span class="status-txt muted">بانتظار الربط</span>';
  }

  function saasStatusText(t) {
    const st = t.subscriptionStatus || t.status;
    if (st === 'suspended') return '<span class="status-txt bad">موقوف</span>';
    if (st === 'soft_suspended') return '<span class="status-txt bad">إيقاف ناعم</span>';
    if (st === 'grace') return '<span class="status-txt warn">فترة سماح</span>';
    if (st === 'trialing') return '<span class="status-txt warn">تجريبي</span>';
    return '<span class="status-txt good">نشط</span>';
  }

  function renderAuth(session) {
    $('#adminLogoutBtn').hidden = true;
    const setup = Boolean(session.needsSetup);
    setHtml($('#adminRoot'), H`<form class="card stack" id="adminAuthForm" style="max-width:440px;margin:7vh auto">
      <div class="stack" style="gap:6px">
        <h1 style="margin:0;font-size:22px">${setup ? 'إعداد كلمة سر مالك المنصة' : 'دخول مركز القيادة (Dukkan HQ)'}</h1>
        <p class="small muted" style="margin:0">${setup ? 'اختر كلمة سر قوية (10 أحرف على الأقل) لحماية لوحة إدارة كل النسخ والعملاء.' : 'أدخل كلمة سر مدير المنصة أو SAAS_ADMIN_KEY.'}</p>
      </div>
      <label class="field">كلمة السر<input type="password" id="admPw" autocomplete="${setup ? 'new-password' : 'current-password'}" required ${setup ? R('minlength="10"') : ''}></label>
      <div class="err" id="admErr"></div>
      <button class="btn primary" type="submit">${setup ? 'حفظ والدخول' : 'دخول'}</button>
    </form>`);

    $('#adminAuthForm').onsubmit = async (e) => {
      e.preventDefault();
      $('#admErr').textContent = '';
      try {
        await api(setup ? '/api/saas/admin/setup' : '/api/saas/admin/login', {
          method: 'POST',
          body: { password: $('#admPw').value },
        });
        boot();
      } catch (err) {
        $('#admErr').textContent = err.message;
      }
    };
  }

  const VIEWS = () => window.DK_SAAS_ADMIN_VIEWS;
  const viewCtx = () => ({ api, toast, showDialog, copyText, esc, num, money, relTime, fmtBytes, healthText, DEPLOY_LABELS, PLAN_LABELS });
  const openCreateInstanceModal = (onDone) => VIEWS().openCreateInstanceModal(viewCtx(), onDone);
  const openInstanceDetail = (id, onChanged) => VIEWS().openInstanceDetail(viewCtx(), id, onChanged);
  const openCreateTenantModal = (onDone) => VIEWS().openCreateTenantModal(viewCtx(), onDone);
  const openProofModal = (reqId) => VIEWS().openProofModal(viewCtx(), reqId);
  const openRejectModal = (reqId, onDone) => VIEWS().openRejectModal(viewCtx(), reqId, onDone);

  function filterInstances(list) {
    const q = fleetQuery.trim().toLowerCase();
    return list.filter((i) => {
      if (fleetFilter === 'online' && !i.isOnline) return false;
      if (fleetFilter === 'attention' && !(i.isStale || i.isExpired || i.hasErrors || (i.daysLeft !== null && i.daysLeft <= 7))) return false;
      if (fleetFilter === 'suspended' && !['suspended', 'killed', 'read_only', 'cancelled'].includes(i.status)) return false;
      if (fleetFilter === 'error' && !i.hasErrors) return false;
      if (q) {
        const hay = `${i.businessName} ${i.storeCode} ${i.ownerName} ${i.ownerPhone} ${i.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderFleetTab() {
    const hq = cachedHq || { summary: {}, instances: [], alerts: [] };
    const s = hq.summary || {};
    const rows = filterInstances(hq.instances || []);
    const filters = [
      ['all', `الكل (${num(s.totalInstances || 0)})`],
      ['online', `أونلاين (${num(s.online || 0)})`],
      ['attention', `يحتاج متابعة (${num(s.attention || 0)})`],
      ['error', `به أعطال (${num(s.openErrors || 0)})`],
      ['suspended', `موقوف (${num(s.suspended || 0)})`],
    ];

    return `<div class="stack" style="gap:16px">
      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">إجمالي النسخ المباعة</span><span class="val">${num(s.totalInstances || 0)}</span><span class="sub">${num(s.online || 0)} أونلاين الآن</span></div>
        <div class="kpi good"><span class="lbl2">مبيعات اليوم (الأسطول)</span><span class="val">${money(s.salesTodayTotal || 0)}</span><span class="sub">${num(s.salesTodayCount || 0)} فاتورة</span></div>
        <div class="kpi"><span class="lbl2">الأجهزة المتصلة</span><span class="val">${num(s.totalDevices || 0)}</span><span class="sub">${num(s.offline || 0)} نسخة أوفلاين</span></div>
        <div class="kpi ${s.openErrors ? 'bad' : ''}"><span class="lbl2">أعطال وتنبيهات مفتوحة</span><span class="val">${num(s.openErrors || 0)}</span><span class="sub">${num(s.attention || 0)} نسخة تحتاج متابعة</span></div>
      </div>

      ${(hq.alerts || []).length ? `<section class="card stack" style="gap:8px">
        <strong class="small">تنبيهات تلقائية (${num(hq.alerts.length)})</strong>
        <div class="stack" style="gap:6px">${hq.alerts.slice(0, 6).map((a) => `<div class="row small" style="justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:6px">
          <span><b class="status-txt ${a.severity === 'critical' ? 'bad' : 'warn'}">${esc(a.businessName)}</b> · ${esc(a.message)}</span>
          <button class="btn xs" type="button" data-open-inst="${esc(a.instanceId)}">فحص</button>
        </div>`).join('')}</div>
      </section>` : ''}

      <section class="card stack" style="gap:12px">
        <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">
          <div class="search-wrap" style="min-width:220px"><input type="search" id="hqSearch" value="${esc(fleetQuery)}" placeholder="ابحث باسم المحل أو الكود أو الهاتف..."></div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            ${filters.map(([k, lbl]) => `<button class="btn xs ${fleetFilter === k ? 'primary' : ''}" type="button" data-flt="${k}">${esc(lbl)}</button>`).join('')}
          </div>
          <span class="spacer"></span>
          <button class="btn sm primary" type="button" id="hqNewInstBtn">+ نسخة عميل جديدة</button>
        </div>

        ${rows.length ? `<div class="table-wrap"><table>
          <thead><tr><th>المحل / الكود</th><th>الحالة</th><th>آخر نبض</th><th>مبيعات اليوم</th><th>الموظفون / الأجهزة</th><th>الباقة والصلاحية</th><th></th></tr></thead>
          <tbody>${rows.map((i) => {
            const m = i.metrics || {};
            return `<tr>
              <td><b>${esc(i.businessName)}</b><br><span class="mono xs muted">${esc(i.storeCode)} · ${esc(i.appVersion || '—')}</span></td>
              <td>${healthText(i)}</td>
              <td class="small muted">${esc(relTime(i.lastSeenAt))}</td>
              <td class="num small">${m.salesTodayCount !== undefined ? `<b>${num(m.salesTodayTotal)}</b><br><span class="xs muted">${num(m.salesTodayCount)} فاتورة</span>` : '—'}</td>
              <td class="num small muted">${m.staffCount !== undefined ? `${num(m.staffCount)} موظف · ${num((m.activeSessions || 0) + (m.syncDevices || 0))} جهاز` : '—'}</td>
              <td class="small">${esc(PLAN_LABELS[i.plan] || i.plan)}<br><span class="xs muted">${i.expiresAt ? esc(String(i.expiresAt).slice(0, 10)) : 'مفتوحة'}</span></td>
              <td><button class="btn xs" type="button" data-open-inst="${esc(i.id)}">إدارة</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : `<div class="empty"><b>لا توجد نسخ مطابقة</b><span class="small muted">سجّل أول نسخة مباعة لعميل وستبدأ بمتابعة نشاطها تلقائيًا فور ربطها بالرمز.</span></div>`}
      </section>
    </div>`;
  }

  function renderSaasTab() {
    const data = cachedSaas || { summary: {}, tenants: [] };
    const sm = data.summary || {};
    const tenants = data.tenants || [];
    return `<div class="stack" style="gap:16px">
      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">المتاجر السحابية</span><span class="val">${num(sm.totalTenants)}</span><span class="sub">${num(sm.activePaid)} مدفوع</span></div>
        <div class="kpi"><span class="lbl2">تجريبية</span><span class="val">${num(sm.trialing)}</span></div>
        <div class="kpi"><span class="lbl2">سماح / إيقاف ناعم</span><span class="val">${num(sm.inGrace || 0)} / ${num(sm.softSuspended || 0)}</span></div>
        <div class="kpi good"><span class="lbl2">الإيراد الشهري (MRR)</span><span class="val">${money(sm.mrr)}</span><span class="sub">${num(sm.paidPayments || 0)} دفعة</span></div>
      </div>

      <section class="card stack" style="gap:12px">
        <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">
          <strong class="small">المتاجر المسجّلة (${num(tenants.length)})</strong>
          <span class="xs muted">نشط بالذاكرة: ${num(sm.activeWorkspaces || 0)}</span>
          <span class="spacer"></span>
          <button class="btn sm" type="button" id="admRemindersBtn">تشغيل التذكيرات</button>
          <button class="btn sm primary" type="button" id="admNewTenantBtn">+ متجر سحابي</button>
        </div>
        ${tenants.length ? `<div class="table-wrap"><table>
          <thead><tr><th>المتجر</th><th>المالك</th><th>الحالة</th><th>الباقة</th><th>الاستهلاك</th><th>إجراءات</th></tr></thead>
          <tbody>${tenants.map((t) => `<tr>
            <td><b>${esc(t.businessName)}</b><br><a class="mono xs" href="${esc(safeUrl(t.workspaceUrl))}" target="_blank" rel="noopener">/t/${esc(t.slug)}/</a> · <a class="xs muted" href="${esc(safeUrl(t.storeUrl))}" target="_blank" rel="noopener">المتجر</a></td>
            <td class="small ltr">${esc(t.ownerEmail)}</td>
            <td>${saasStatusText(t)}</td>
            <td><select data-plan-slug="${esc(t.slug)}" style="min-height:32px;padding:4px 8px">
              ${['trial', 'starter', 'pro', 'business', 'scale', 'enterprise'].map((p) => `<option value="${p}" ${t.plan === p ? 'selected' : ''}>${esc(PLAN_LABELS[p])}</option>`).join('')}
            </select></td>
            <td class="small muted">${t.usage?.products != null ? `${num(t.usage.products)} منتج · ${num(t.usage.monthlySales)} فاتورة` : 'خامل'}</td>
            <td><div class="row nowrap" style="gap:5px">
              <button class="btn xs" type="button" data-ext-slug="${esc(t.slug)}" data-ext-days="30">+30ي</button>
              <button class="btn xs ${t.status === 'suspended' ? 'primary' : 'danger'}" type="button" data-tog-slug="${esc(t.slug)}" data-tog-status="${t.status === 'suspended' ? 'active' : 'suspended'}">${t.status === 'suspended' ? 'تفعيل' : 'إيقاف'}</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty"><b>لا توجد متاجر سحابية بعد</b></div>'}
      </section>
    </div>`;
  }

  const TABS = () => window.DK_SAAS_ADMIN_TABS;
  const tabCtx = () => ({ cachedSaas, cachedHq, cachedLicenses, lastIssuedKey, manualQuery, esc, num, money, relTime, PLAN_LABELS, METHOD_LABELS });
  const renderRequestsTab = () => TABS().renderRequestsTab(tabCtx());
  const renderErrorsTab = () => TABS().renderErrorsTab(tabCtx());
  const renderBroadcastsTab = () => TABS().renderBroadcastsTab(tabCtx());
  const renderSettingsTab = () => TABS().renderSettingsTab(tabCtx());
  const renderLicensesTab = () => TABS().renderLicensesTab(tabCtx());
  const renderManualTab = () => TABS().renderManualTab(tabCtx());

  async function refreshData() {
    const [saas, hq, lics] = await Promise.all([
      api('/api/saas/admin/overview'),
      api('/api/saas/admin/hq/overview'),
      api('/api/saas/admin/hq/licenses').catch(() => ({ serverSigningEnabled: false, licenses: [] })),
    ]);
    cachedSaas = saas;
    cachedHq = hq;
    cachedLicenses = lics;
  }

  function draw() {
    $('#adminLogoutBtn').hidden = false;
    const pendingReqs = (cachedSaas?.upgradeRequests || []).filter((r) => r.status === 'pending').length;
    const openErrs = cachedHq?.summary?.openErrors || 0;
    const tabs = [
      ['fleet', 'النسخ المباعة (HQ)'],
      ['saas', 'المتاجر السحابية'],
      ['licenses', 'مصنع التراخيص'],
      ['manual', 'دليل المالك (1-ي)'],
      ['requests', `طلبات الترقية${pendingReqs ? ` (${num(pendingReqs)})` : ''}`],
      ['errors', `الأعطال${openErrs ? ` (${num(openErrs)})` : ''}`],
      ['broadcasts', 'الرسائل الجماعية'],
      ['settings', 'التحصيل والإعدادات'],
    ];

    let bodyHtml = '';
    if (activeTab === 'fleet') bodyHtml = renderFleetTab();
    else if (activeTab === 'saas') bodyHtml = renderSaasTab();
    else if (activeTab === 'licenses') bodyHtml = renderLicensesTab();
    else if (activeTab === 'manual') bodyHtml = renderManualTab();
    else if (activeTab === 'requests') bodyHtml = renderRequestsTab();
    else if (activeTab === 'errors') bodyHtml = renderErrorsTab();
    else if (activeTab === 'broadcasts') bodyHtml = renderBroadcastsTab();
    else bodyHtml = renderSettingsTab();

    setHtml($('#adminRoot'), H`<div class="stack" style="gap:16px">
      <div class="hq-tabs-bar">
        <div class="hq-tabs" role="tablist">
          ${tabs.map(([k, lbl]) => H`<button class="hq-tab ${activeTab === k ? 'on' : ''}" type="button" data-tab="${k}">${lbl}</button>`)}
        </div>
        <button class="btn sm" type="button" id="hqRefreshBtn">تحديث</button>
      </div>
      ${R(bodyHtml)}
    </div>`);

    $$('[data-tab]').forEach((b) => { b.onclick = () => { activeTab = b.dataset.tab; draw(); }; });
    $('#hqRefreshBtn').onclick = () => renderDashboard().catch((err) => toast(err.message));

    if ($('#hqNewInstBtn')) $('#hqNewInstBtn').onclick = () => openCreateInstanceModal(() => renderDashboard());
    if ($('#hqSearch')) {
      $('#hqSearch').oninput = (e) => {
        fleetQuery = e.target.value;
        draw();
        const i = $('#hqSearch');
        if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
      };
    }
    $$('[data-flt]').forEach((b) => { b.onclick = () => { fleetFilter = b.dataset.flt; draw(); }; });
    $$('[data-open-inst]').forEach((b) => { b.onclick = () => openInstanceDetail(b.dataset.openInst, () => renderDashboard()); });

    if ($('#admNewTenantBtn')) $('#admNewTenantBtn').onclick = () => openCreateTenantModal(() => renderDashboard());
    if ($('#admRemindersBtn')) {
      $('#admRemindersBtn').onclick = async () => {
        try {
          const res = await api('/api/saas/admin/reminders/run', { method: 'POST', body: {} });
          toast(`تم فحص ${num(res.checked)} متجر وإرسال ${num((res.dispatched || []).length)} تذكير.`);
        } catch (err) { toast(err.message); }
      };
    }
    $$('[data-plan-slug]').forEach((sel) => {
      sel.onchange = async () => {
        try {
          await api(`/api/saas/admin/tenants/${encodeURIComponent(sel.dataset.planSlug)}`, {
            method: 'PATCH',
            body: { plan: sel.value, status: sel.value === 'trial' ? 'trialing' : 'active' },
          });
          toast('تم تحديث الباقة');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-ext-slug]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/tenants/${encodeURIComponent(b.dataset.extSlug)}`, {
            method: 'PATCH',
            body: { extendDays: Number(b.dataset.extDays), status: 'active' },
          });
          toast('تم تمديد الاشتراك');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-tog-slug]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/tenants/${encodeURIComponent(b.dataset.togSlug)}`, {
            method: 'PATCH',
            body: { status: b.dataset.togStatus },
          });
          toast('تم تحديث حالة المتجر');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-proof-id]').forEach((b) => { b.onclick = () => openProofModal(b.dataset.proofId); });
    $$('[data-res-approve]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/upgrade-requests/${encodeURIComponent(b.dataset.resApprove)}/resolve`, {
            method: 'POST',
            body: { action: 'approve' },
          });
          toast('تم قبول الترقية');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-res-reject]').forEach((b) => { b.onclick = () => openRejectModal(b.dataset.resReject, () => renderDashboard()); });

    $$('[data-fix-err]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/errors/${encodeURIComponent(b.dataset.fixErr)}/resolve`, { method: 'POST', body: {} });
          toast('تم إغلاق العطل');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });

    if ($('#hqBroadcastForm')) {
      $('#hqBroadcastForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          await api('/api/saas/admin/hq/broadcasts', {
            method: 'POST',
            body: {
              title: f.title.value,
              message: f.message.value,
              severity: f.severity.value,
              targetPlan: f.targetPlan.value,
            },
          });
          toast('تم نشر الرسالة لكل النسخ المستهدفة');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    }
    $$('[data-del-bc]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/broadcasts/${encodeURIComponent(b.dataset.delBc)}`, { method: 'DELETE' });
          toast('تم حذف الرسالة');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });

    if ($('#hqLicenseForm')) {
      $('#hqLicenseForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          const out = await api('/api/saas/admin/hq/licenses/issue', {
            method: 'POST',
            body: {
              shopName: f.shopName.value,
              storeCode: f.storeCode.value,
              plan: f.plan.value,
              days: Number(f.days.value || 365),
              maxBranches: f.maxBranches.value ? Number(f.maxBranches.value) : null,
              maxUsers: f.maxUsers.value ? Number(f.maxUsers.value) : null,
              note: f.note.value,
            },
          });
          lastIssuedKey = out;
          toast(out.serverSigned ? 'تم إصدار وتوقيع المفتاح ✓' : 'تم تسجيل الترخيص وتجهيز أمر التوقيع الأوفلاين ✓');
          await refreshData();
          draw();
        } catch (err) { toast(err.message); }
      };
    }
    if ($('#copyIssuedKeyBtn') && lastIssuedKey?.licenseKey) {
      $('#copyIssuedKeyBtn').onclick = () => copyText(lastIssuedKey.licenseKey, 'تم نسخ مفتاح الترخيص');
    }
    if ($('#copyCliBtn') && lastIssuedKey?.cliCommand) {
      $('#copyCliBtn').onclick = () => copyText(lastIssuedKey.cliCommand, 'تم نسخ أمر التوقيع');
    }
    $$('[data-rev-lic]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/licenses/${encodeURIComponent(b.dataset.revLic)}/revoke`, { method: 'POST', body: {} });
          toast('تم إلغاء الترخيص');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    if ($('#hqManualSearch')) {
      $('#hqManualSearch').oninput = (e) => {
        manualQuery = e.target.value;
        draw();
        const i = $('#hqManualSearch');
        if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
      };
    }

    if ($('#admPaySettingsForm')) {
      $('#admPaySettingsForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          await api('/api/saas/admin/payment-settings', {
            method: 'PUT',
            body: {
              instapayHandle: f.instapayHandle.value,
              vodafoneCashNumber: f.vodafoneCashNumber.value,
              bankAccountText: f.bankAccountText.value,
              instructions: f.instructions.value,
            },
          });
          toast('تم حفظ إعدادات التحصيل');
        } catch (err) { toast(err.message); }
      };
    }
  }

  async function renderDashboard() {
    await refreshData();
    draw();
  }

  $('#adminLogoutBtn').onclick = async () => {
    try { await api('/api/saas/admin/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
    boot();
  };

  async function boot() {
    try {
      const s = await api('/api/saas/admin/session');
      if (!s.authed) return renderAuth(s);
      await renderDashboard();
    } catch (err) {
      setHtml($('#adminRoot'), H`<div class="card"><p class="err" style="margin:0">${err.message}</p></div>`);
    }
  }

  boot();
})();
