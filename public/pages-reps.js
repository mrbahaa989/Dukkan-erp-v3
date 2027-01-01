/* Dukkan ERP — Owner Field Sales Reps (Van Sales) Management Dashboard */
(function () {
  'use strict';
  const DK = () => window.DK;
  const api = (...a) => DK().api(...a);
  const esc = (s) => DK().esc(s);
  const num = (n) => DK().num(n);
  const money = (n) => DK().money(n);
  const toast = (m) => DK().toast(m);
  const safeHtml = window.safeHtml, rawHtml = window.rawHtml, setSafeHtml = window.DK_SAFE.setHtml, safeUrl = window.safeUrl;
  const cur = () => DK().B?.currency || 'ج.م';
  const RT = () => window.DK_REPS_TABS;
  const dt = (iso) => RT().dt(iso);
  const hm = (iso) => RT().hm(iso);
  const todayIso = () => RT().todayIso();
  const osmLink = (geo) => RT().osmLink(geo);
  const riskColor = (score) => RT().riskColor(score);

  function ensureStyles() {
    if (document.getElementById('dk-reps-style')) return;
    const st = document.createElement('style');
    st.id = 'dk-reps-style';
    st.textContent = `
      .reps-tabs{display:flex;gap:4px;overflow-x:auto;padding:4px;background:var(--surface2,#eef2f0);border-radius:10px;max-width:100%;scrollbar-width:thin}
      .reps-tab{border:0;background:transparent;color:var(--muted,#52605d);padding:8px 12px;border-radius:8px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;min-height:40px;flex-shrink:0}
      .reps-tab.active{background:var(--surface,#fff);color:var(--ink,#132220);box-shadow:0 1px 3px rgba(0,0,0,.08)}
      .reps-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:14px}
      .rep-card{background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:16px;display:grid;gap:11px}
      .rep-card.alert-sos{border-color:#dc2626}
      .rep-metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:10px 0;border-top:1px solid var(--line,#e2e8e6);border-bottom:1px solid var(--line,#e2e8e6)}
      .rep-m{display:grid;gap:2px}
      .rep-m small{font-size:11.5px;color:var(--muted,#5b6b68)}
      .rep-m b{font-size:14px;font-variant-numeric:tabular-nums}
      .reps-alerts{display:grid;gap:6px}
      .reps-alert{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line,#e2e8e6);border-radius:10px;background:var(--surface,#fff);font-size:13px;flex-wrap:wrap}
      .reps-alert.warn{border-color:#f59e0b66;background:#fffbeb}
      .reps-alert.bad{border-color:#dc262655;background:#fef2f2}
      .rep-meta-line{font-size:12px;color:var(--muted,#5b6b68);display:flex;flex-wrap:wrap;gap:6px;align-items:center}
      .reps-status-dot{width:8px;height:8px;border-radius:999px;display:inline-block}
      .reps-status-dot.on{background:#059669}
      .reps-status-dot.off{background:#94a3b8}
      .reps-status-dot.bad{background:#dc2626}
      .rep-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      @media(max-width:680px){.rep-form-grid{grid-template-columns:1fr}.rep-metrics{grid-template-columns:repeat(2,1fr)}}
      .reps-tbl-wrap{overflow:auto;border:1px solid var(--line,#e2e8e6);border-radius:12px;background:var(--surface,#fff)}
      .reps-tbl{width:100%;border-collapse:collapse;font-size:13px;min-width:680px}
      .reps-tbl th,.reps-tbl td{padding:9px 10px;border-bottom:1px solid var(--line,#e2e8e6);text-align:start;white-space:nowrap}
      .reps-tbl th{font-size:12px;color:var(--muted,#5b6b68);font-weight:600;background:var(--bg,#f6f8f7)}
      .reps-tbl tr:last-child td{border-bottom:0}
      .reps-checks{display:grid;gap:8px;padding:10px 12px;background:var(--bg,#f6f8f7);border-radius:10px}
      .reps-checks label{display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
      .reps-qr-box{display:grid;place-items:center;gap:10px;padding:16px;border:1px solid var(--line,#e2e8e6);border-radius:12px;background:#fff}
      .reps-qr-box img{width:220px;height:220px;display:block}
      .reps-pair-code{font-size:28px;font-weight:700;letter-spacing:6px;direction:ltr;font-family:"IBM Plex Mono",monospace}
      .reps-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--muted,#5b6b68);align-items:center}
      .reps-legend span{display:inline-flex;align-items:center;gap:5px}
      .reps-legend i{width:10px;height:10px;border-radius:999px;display:inline-block}
      .reps-risk-bar{height:6px;width:72px;background:var(--line,#e2e8e6);border-radius:99px;overflow:hidden;display:inline-block;vertical-align:middle;margin-inline-start:6px}
      .reps-risk-bar > b{display:block;height:100%}
    `;
    document.head.appendChild(st);
  }

  const printSettlementVoucher = (s) => RT().printSettlementVoucher(s);
  const printInventorySheet = (rep, items) => RT().printInventorySheet(rep, items);

  window.DKP = window.DKP || {};
  window.DKP.reps = async function renderReps(main) {
    ensureStyles();
    let activeTab = 'overview';
    let selectedRouteRepId = '';
    let dayMapRepId = '';
    let dayMapDate = todayIso();
    let attRepId = '';
    let attDate = '';
    let dash = null;
    let reqData = { requests: [], transfers: [], returns: [], creditRequests: [] };
    let settlements = [];
    let liveTimer = null;
    let liveAutoRefresh = false;
    function stopLiveTimer() {
      if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    }
    const onRepsHashLeave = () => {
      if (!/^#reps(?:$|[/?])/.test(location.hash || '')) {
        stopLiveTimer();
        window.removeEventListener('hashchange', onRepsHashLeave);
      }
    };
    window.addEventListener('hashchange', onRepsHashLeave);

    async function reload() {
      setSafeHtml(main, rawHtml(DK().skeleton(4)));
      const [d, r, s] = await Promise.all([
        api('/api/reps/dashboard'),
        api('/api/reps/requests'),
        api('/api/reps/settlements'),
      ]);
      dash = d;
      reqData = r;
      settlements = s.settlements || [];
      if (!selectedRouteRepId && dash.reps.length) selectedRouteRepId = dash.reps[0].id;
      if (!dayMapRepId && dash.reps.length) dayMapRepId = dash.reps[0].id;
      await paint();
    }

    function openRepForm(existing = null) {
      const s = dash.settings || {};
      const d = DK().dialog(`<form id="repForm" class="stack" style="gap:12px">
        <div class="row" style="align-items:center"><h2 style="margin:0">${existing ? `تعديل المندوب: ${esc(existing.name)}` : 'إضافة مندوب / مندوبة مبيعات'}</h2><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
        <div class="rep-form-grid">
          <label class="field">اسم المندوب / المندوبة<input name="name" required maxlength="80" value="${esc(existing?.name || '')}" placeholder="مثال: سارة أحمد"></label>
          <label class="field">رقم الهاتف<input name="phone" class="ltr" maxlength="30" value="${esc(existing?.phone || '')}" placeholder="010..."></label>
          <label class="field">المركبة / خط التوزيع<input name="vehicle" maxlength="60" value="${esc(existing?.vehicle || '')}" placeholder="مثال: قطاع وسط البلد"></label>
          <label class="field">هدف المبيعات اليومي<input name="dailyTarget" type="number" step="0.01" min="0" value="${esc(existing?.dailyTarget ?? 0)}"></label>
          <label class="field">نسبة العمولة من التحصيل الفعلي (%)<input name="commissionRate" type="number" step="0.1" min="0" max="100" value="${esc(existing?.commissionRate ?? s.defaultCommissionRate ?? 2)}"></label>
          <label class="field">الحد الأقصى للخصم المسموح (%)<input name="maxDiscountPercent" type="number" step="0.1" min="0" max="100" value="${esc(existing?.maxDiscountPercent ?? s.defaultMaxDiscountPercent ?? 5)}"></label>
          ${!existing ? `
            <label class="field">اسم الدخول على الموبايل (اختياري)<input name="userName" maxlength="40" placeholder="اتركه فارغًا ليكون بنفس الاسم"></label>
            <label class="field">رقم سري PIN للدخول (6-8 أرقام)<input name="pin" class="ltr mono" pattern="\\d{6,8}" maxlength="8" placeholder="6 أرقام على الأقل"></label>
          ` : ''}
        </div>
        <div class="reps-checks">
          <label><input type="checkbox" name="separateDamaged" ${(existing ? existing.separateDamaged : s.separateDamaged) ? 'checked' : ''}> فصل المرتجع التالف والمنتهي في عهدة مستقلة</label>
          <label><input type="checkbox" name="requireOwnerApprovalForDamaged" ${(existing ? existing.requireOwnerApprovalForDamaged : s.requireOwnerApprovalForDamaged) ? 'checked' : ''}> اشتراط موافقة المالك قبل قبول المرتجع التالف</label>
          <label><input type="checkbox" name="strictVarianceLock" ${(existing ? existing.strictVarianceLock : s.strictVarianceLock) ? 'checked' : ''}> قفل صارم يمنع إغلاق التسوية عند وجود فرق غير مفسّر</label>
        </div>
        <div class="err small" id="repFormErr"></div>
        <div class="row"><button class="btn primary" type="submit">${existing ? 'حفظ التعديلات' : 'إنشاء المندوب وعهدته'}</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`, true);
      d.querySelector('#repForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const body = {
          name: f.name.value.trim(),
          phone: f.phone.value.trim(),
          vehicle: f.vehicle.value.trim(),
          dailyTarget: f.dailyTarget.value,
          commissionRate: f.commissionRate.value,
          maxDiscountPercent: f.maxDiscountPercent.value,
          separateDamaged: f.separateDamaged.checked,
          requireOwnerApprovalForDamaged: f.requireOwnerApprovalForDamaged.checked,
          strictVarianceLock: f.strictVarianceLock.checked,
        };
        if (!existing && f.pin.value.trim()) {
          body.pin = f.pin.value.trim();
          body.userName = f.userName.value.trim() || body.name;
        }
        try {
          if (existing) await api(`/api/reps/${existing.id}`, { method: 'PUT', body });
          else await api('/api/reps', { method: 'POST', body });
          d.close();
          toast(existing ? 'تم تحديث بيانات المندوب' : 'تم إنشاء المندوب ومخزن عهدته بنجاح');
          await reload();
        } catch (err) {
          d.querySelector('#repFormErr').textContent = err.message;
        }
      };
    }

    async function openPairingModal(rep) {
      try {
        const out = await api(`/api/reps/${rep.id}/pair`, { method: 'POST', body: { label: `موبايل ${rep.name}`, baseUrl: location.origin } });
        const qrData = out.qrPayload || out.pairing?.qrPayload || JSON.stringify({ url: location.origin, code: out.code || out.pairing?.code, repId: rep.id });
        const code = out.code || out.pairing?.code || '';
        const exp = out.expiresAt || out.pairing?.expiresAt || '';
        const qrUrl = `/api/public/qr.svg?data=${encodeURIComponent(qrData)}`;
        const d = DK().dialog(`<div class="stack" style="gap:12px">
          <div class="row" style="align-items:center"><h2 style="margin:0">ربط موبايل: ${esc(rep.name)}</h2><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
          <p class="small muted" style="margin:0">افتح تطبيق المندوبات على موبايل الأندرويد، امسح هذا الرمز (أو أدخل الكود أدناه) مع الرقم السري PIN الخاص بحساب المندوبة. ربط جهاز جديد يلغي الجهاز السابق تلقائيًا.</p>
          ${out.publicUrl ? '' : '<p class="small err" style="margin:0">مفيش رابط إنترنت ثابت: الربط ده هيشتغل على شبكة المحل بس.</p>'}
          ${out.appUrl ? `<div class="reps-qr-box"><b>١) أول مرة: امسح بكاميرا الموبايل لتنزيل التطبيق</b><img src="/api/public/qr.svg?data=${encodeURIComponent(out.appUrl)}" alt="QR تنزيل التطبيق"></div>` : ''}
          ${out.publicUrl ? `<p class="small muted" style="margin:0">آيفون أو من غير تطبيق: <span class="ltr">${esc(out.publicUrl)}/#rep</span> ثم الدخول باسم المندوب والـ PIN.</p>` : ''}
          <div class="reps-qr-box">
            <b>٢) امسح من جوه التطبيق للربط</b>
            <img src="${esc(qrUrl)}" alt="QR ربط الموبايل">
            <div class="reps-pair-code">${esc(code)}</div>
            <div class="small muted">صالح حتى: ${dt(exp)}</div>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn sm" type="button" id="copyPairCode">نسخ الكود</button>
            <span class="spacer"></span>
            <button class="btn primary sm" type="button" data-close>تم</button>
          </div>
        </div>`);
        d.querySelector('#copyPairCode').onclick = () => { navigator.clipboard?.writeText(String(code)); toast('تم نسخ كود الربط'); };
      } catch (err) {
        toast(err.message);
      }
    }

    async function openInventoryModal(repId) {
      const res = await api(`/api/reps/${repId}/inventory`);
      const items = res.items || [];
      const d = DK().dialog(`<div class="stack" style="gap:12px">
        <div class="row" style="align-items:center">
          <div><h2 style="margin:0">عهدة ${esc(res.rep.name)}</h2><div class="rep-meta-line">${esc(res.rep.code)} · قيمة المتبقي بالتكلفة: ${num(res.totals.stockValueAtCost)} ${esc(cur())} · بسعر البيع: ${num(res.totals.stockValueAtPrice)} ${esc(cur())}</div></div>
          <span class="spacer"></span>
          <button class="btn sm" type="button" id="invPrint">طباعة الكشف</button>
          <button class="btn sm" type="button" data-close>إغلاق</button>
        </div>
        ${items.length ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>الصنف</th><th>الوحدة</th><th>المستلم</th><th>المباع</th><th>مرتجع سليم</th><th>تالف</th><th>محوّل</th><th>المتبقي سليم</th><th>المتبقي تالف</th></tr></thead>
          <tbody>${items.map((it) => `<tr>
            <td><b>${esc(it.name)}</b></td>
            <td>${esc(it.unit)}</td>
            <td class="mono">${num(it.received)}</td>
            <td class="mono">${num(it.sold)}</td>
            <td class="mono">${num(it.returnedGood)}</td>
            <td class="mono">${num(it.returnedDamaged)}</td>
            <td class="mono">${num(it.transferredIn - it.transferredOut)}</td>
            <td class="mono"><b>${num(it.remainingGood)}</b></td>
            <td class="mono" style="color:${it.remainingDamaged > 0 ? 'var(--bad,#dc2626)' : 'inherit'}">${num(it.remainingDamaged)}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted small" style="margin:12px 0">لا توجد بضاعة حاليًا في عهدة هذا المندوب.</p>'}
      </div>`, true);
      d.querySelector('#invPrint').onclick = () => printInventorySheet(res.rep, items);
    }

    async function openSettlementModal(repId) {
      const prev = await api(`/api/reps/${repId}/settlement/preview`);
      const m = prev.metrics;
      const inv = prev.inventory || [];
      const d = DK().dialog(`<form id="settleForm" class="stack" style="gap:12px">
        <div class="row" style="align-items:center">
          <div><h2 style="margin:0">تسوية يومية: ${esc(prev.rep.name)}</h2><div class="rep-meta-line">${num(m.invoicesCount)} فاتورة · نسبة العمولة: ${num(m.commissionRate)}% من التحصيل الفعلي ${prev.rep.strictVarianceLock ? '· القفل الصارم مفعّل' : ''}</div></div>
          <span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button>
        </div>
        <div class="grid2" style="gap:10px">
          <div class="kpi"><small>المبيعات النقدية + الدفعات المقدمة</small><b class="mono">${money(m.cashSales + m.downPayments)}</b></div>
          <div class="kpi"><small>تحصيل مديونيات نقدي</small><b class="mono">${money(m.collectionsCash)}</b></div>
          <div class="kpi"><small>مصروفات الطريق / المرتجعات النقدية</small><b class="mono">${num(m.expensesTotal)} / ${num(m.cashReturns)}</b></div>
          <div class="kpi"><small>الكاش المتوقع توريده</small><b class="mono" id="stExp">${money(m.expectedCash)}</b></div>
        </div>
        <div class="rep-form-grid">
          <label class="field">الكاش المسلّم فعليًا (${esc(cur())})<input name="actualCash" type="number" step="0.01" min="0" value="${esc(m.expectedCash)}" required></label>
          <label class="field">التعامل مع البضاعة السليمة المتبقية<select name="returnMode"><option value="return_all">إرجاع كل المتبقي للمخزن الرئيسي</option><option value="carry_over">ترحيل المتبقي كرصيد لليوم التالي</option></select></label>
        </div>
        <div class="small" id="cashDiffInfo">الفرق: <b class="mono">0</b> · العمولة المستحقة تلقائيًا: <b class="mono">${num(m.commissionDue)} ${esc(cur())}</b></div>
        ${inv.length ? `<div class="reps-tbl-wrap" style="max-height:220px"><table class="reps-tbl">
          <thead><tr><th>الصنف</th><th>الدفتري (سليم)</th><th>الجرد الفعلي</th><th>التالف</th></tr></thead>
          <tbody>${inv.map((it) => `<tr><td>${esc(it.name)}</td><td class="mono">${num(it.remainingGood)} ${esc(it.unit)}</td><td><input type="number" step="0.001" min="0" data-count-pid="${esc(it.productId)}" value="${esc(it.remainingGood)}" style="width:100px"></td><td class="mono">${num(it.remainingDamaged)}</td></tr>`).join('')}</tbody>
        </table></div>` : ''}
        <div class="reps-checks">
          <label><input type="checkbox" name="returnDamaged" checked> تسليم البضاعة التالفة والمنتهية لمخزن التالف الرئيسي</label>
          <label><input type="checkbox" name="payCommissionNow" checked> صرف عمولة التحصيل (${num(m.commissionDue)} ${esc(cur())}) فورًا من الصندوق</label>
          <label><input type="checkbox" name="writeOffShortage"> تحميل عجز الكاش كمصروف خسارة/عجز جرد بدلًا من رصيد المندوب</label>
          <label><input type="checkbox" name="approveVariance"> موافقة المالك على الفروقات (مطلوبة مع القفل الصارم عند وجود فرق)</label>
        </div>
        <label class="field">ملاحظة المراجعة / تفسير أي فرق<textarea name="note" rows="2" maxlength="300" placeholder="تظهر في سند التسوية المطبوع"></textarea></label>
        <div class="err small" id="settleErr"></div>
        <div class="row"><button class="btn primary" type="submit">اعتماد التسوية وإصدار السند</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`, true);

      const cashIn = d.querySelector('input[name="actualCash"]');
      const diffInfo = d.querySelector('#cashDiffInfo');
      cashIn.oninput = () => {
        const diff = Math.round(((Number(cashIn.value) || 0) - m.expectedCash) * 100) / 100;
        const label = diff < -0.009 ? 'عجز' : diff > 0.009 ? 'زيادة' : 'مطابق';
        setSafeHtml(diffInfo, safeHtml`الفرق (${label}): <b class="mono" style="color:${diff < 0 ? 'var(--bad,#dc2626)' : diff > 0 ? '#059669' : 'inherit'}">${num(diff)} ${cur()}</b> · العمولة المستحقة تلقائيًا: <b class="mono">${num(m.commissionDue)} ${cur()}</b>`);
      };

      d.querySelector('#settleForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const stockCounts = [...d.querySelectorAll('[data-count-pid]')].map((el) => ({
          productId: el.dataset.countPid,
          actualQty: Number(el.value),
        }));
        try {
          const out = await api(`/api/reps/${repId}/settlement/close`, {
            method: 'POST',
            body: {
              actualCash: Number(f.actualCash.value),
              returnMode: f.returnMode.value,
              returnDamaged: f.returnDamaged.checked,
              payCommissionNow: f.payCommissionNow.checked,
              writeOffShortage: f.writeOffShortage.checked,
              approveVariance: f.approveVariance.checked,
              note: f.note.value.trim(),
              stockCounts,
            },
          });
          d.close();
          toast(`تمت التسوية #${out.settlement.no} بنجاح`);
          printSettlementVoucher(out.settlement);
          await reload();
        } catch (err) {
          d.querySelector('#settleErr').textContent = err.message;
        }
      };
    }

    const tabCtx = {
      getDash: () => dash,
      getActiveTab: () => activeTab,
      getSelectedRouteRepId: () => selectedRouteRepId,
      setSelectedRouteRepId: (v) => { selectedRouteRepId = v; },
      getDayMapRepId: () => dayMapRepId,
      setDayMapRepId: (v) => { dayMapRepId = v; },
      getDayMapDate: () => dayMapDate,
      setDayMapDate: (v) => { dayMapDate = v; },
      getAttRepId: () => attRepId,
      setAttRepId: (v) => { attRepId = v; },
      getAttDate: () => attDate,
      setAttDate: (v) => { attDate = v; },
      getLiveAutoRefresh: () => liveAutoRefresh,
      setLiveAutoRefresh: (v) => { liveAutoRefresh = v; },
      setLiveTimer: (t) => { liveTimer = t; },
      stopLiveTimer,
      reload,
      paint: () => paint(),
    };
    const paintRouteTab = (container) => RT().paintRouteTab(container, tabCtx);
    const paintLiveMapTab = (container) => RT().paintLiveMapTab(container, tabCtx);
    const paintDayMapTab = (container) => RT().paintDayMapTab(container, tabCtx);
    const paintRiskTab = (container) => RT().paintRiskTab(container);
    const paintAttendanceTab = (container) => RT().paintAttendanceTab(container, tabCtx);
    const paintAlertsTab = (container) => RT().paintAlertsTab(container);

    async function paint() {
      const t = dash.totals;
      const pc = dash.pendingCounts;
      const pendTotal = (pc.stockRequests || 0) + (pc.transfers || 0) + (pc.damagedReturns || 0) + (pc.creditRequests || 0);
      const unreadAlerts = (dash.alerts || []).length;

      setSafeHtml(main, safeHtml`<div class="page stack" style="gap:16px">
        <div class="row" style="align-items:center;flex-wrap:wrap;gap:10px">
          <div>
            <h1 style="margin:0">إدارة المناديب والمندوبات</h1>
            <div class="rep-meta-line">${num(t.repsCount)} مندوب نشط · يعمل الآن: ${num(t.activeShiftsCount || 0)} · خطورة عالية: ${num(t.highRiskCount || 0)}</div>
          </div>
          <span class="spacer"></span>
          <a class="btn sm" href="/guide" target="_blank" rel="noopener">دليل التثبيت</a>
          <a class="btn sm" href="#rep">فتح واجهة المندوب</a>
          <button class="btn primary sm" type="button" id="addRepBtn">+ إضافة مندوب</button>
        </div>

        <div class="grid4" style="gap:12px">
          <div class="kpi"><small>بضاعة في عهدة المناديب</small><b class="mono">${num(t.stockUnitsInField)} وحدة</b><div class="rep-meta-line">تالف: ${num(t.damagedUnitsInField)} · ${num(t.stockValueInField)} ${cur()}</div></div>
          <div class="kpi"><small>مبيعات الفترة الحالية</small><b class="mono">${rawHtml(money(t.salesTotal))}</b><div class="rep-meta-line">يعمل الآن: ${num(t.activeShiftsCount || 0)}</div></div>
          <div class="kpi"><small>الكاش المتوقع توريده</small><b class="mono">${rawHtml(money(t.expectedCash))}</b><div class="rep-meta-line">عمولات مستحقة: ${num(t.commissionDue)} ${cur()}</div></div>
          <div class="kpi"><small>اعتمادات بانتظار قرارك</small><b class="mono">${num(pendTotal)}</b><div class="rep-meta-line">آجل ${num(pc.creditRequests || 0)} · بضاعة ${num(pc.stockRequests || 0)} · تحويل ${num(pc.transfers || 0)} · تالف ${num(pc.damagedReturns || 0)}</div></div>
        </div>

        ${unreadAlerts ? safeHtml`<div class="reps-alerts">${dash.alerts.slice(0, 4).map((al) => safeHtml`<div class="reps-alert ${al.severity === 'bad' ? 'bad' : al.severity === 'warn' ? 'warn' : ''}">
          <span style="flex:1">${al.message}${osmLink(al.geo) ? safeHtml` · <a href="${safeUrl(osmLink(al.geo))}" target="_blank" rel="noopener">عرض الموقع</a>` : ''}</span>
          <span class="xs muted">${dt(al.at)}</span>
          <button class="btn xs" type="button" data-read-alert="${al.id}">تمت القراءة</button>
        </div>`)}</div>` : ''}

        <div class="reps-tabs" role="tablist">
          <button class="reps-tab ${activeTab === 'overview' ? 'active' : ''}" type="button" data-rtab="overview">المناديب والعهدة</button>
          <button class="reps-tab ${activeTab === 'approvals' ? 'active' : ''}" type="button" data-rtab="approvals">الاعتمادات (${num(pendTotal)})</button>
          <button class="reps-tab ${activeTab === 'live' ? 'active' : ''}" type="button" data-rtab="live">الموقع المباشر</button>
          <button class="reps-tab ${activeTab === 'day' ? 'active' : ''}" type="button" data-rtab="day">خريطة اليوم</button>
          <button class="reps-tab ${activeTab === 'risk' ? 'active' : ''}" type="button" data-rtab="risk">الرصد الذكي</button>
          <button class="reps-tab ${activeTab === 'attendance' ? 'active' : ''}" type="button" data-rtab="attendance">سجل الحضور</button>
          <button class="reps-tab ${activeTab === 'alerts' ? 'active' : ''}" type="button" data-rtab="alerts">التنبيهات (${num(unreadAlerts)})</button>
          <button class="reps-tab ${activeTab === 'routes' ? 'active' : ''}" type="button" data-rtab="routes">خطوط السير</button>
          <button class="reps-tab ${activeTab === 'settlements' ? 'active' : ''}" type="button" data-rtab="settlements">التسويات</button>
          <button class="reps-tab ${activeTab === 'settings' ? 'active' : ''}" type="button" data-rtab="settings">الإعدادات</button>
        </div>

        <div id="repsTabBody"></div>
      </div>`);

      main.querySelector('#addRepBtn').onclick = () => openRepForm(null);
      main.querySelectorAll('[data-rtab]').forEach((btn) => {
        btn.onclick = () => { stopLiveTimer(); activeTab = btn.dataset.rtab; paint(); };
      });
      main.querySelectorAll('[data-read-alert]').forEach((btn) => {
        btn.onclick = async () => {
          await api(`/api/reps/alerts/${btn.dataset.readAlert}/read`, { method: 'POST', body: {} });
          await reload();
        };
      });

      const body = main.querySelector('#repsTabBody');

      if (activeTab === 'overview') {
        if (!dash.reps.length) {
          setSafeHtml(body, rawHtml(`<div class="card empty"><b>لا يوجد مناديب مبيعات حتى الآن</b><p class="small muted">أضف أول مندوب لإنشاء مخزن عهدته السليمة والتالفة وحساب دخوله من الموبايل فورًا.</p><button class="btn primary" type="button" id="emptyAddRep">+ إضافة أول مندوب</button></div>`));
          body.querySelector('#emptyAddRep').onclick = () => openRepForm(null);
          return;
        }
        setSafeHtml(body, safeHtml`<div class="reps-grid">${dash.reps.map((r) => {
          const score = r.risk?.score || 0;
          const isBound = Boolean(r.boundDevice?.label || r.boundDevice?.id || r.boundDeviceLabel);
          const devLabel = r.boundDevice?.label || r.boundDeviceLabel || '';
          const shiftOn = Boolean(r.activeShift);
          return safeHtml`<div class="rep-card ${r.risk?.activeSos ? 'alert-sos' : ''}">
          <div class="row" style="align-items:flex-start">
            <div>
              <b style="font-size:16px">${r.name}</b>
              <div class="rep-meta-line">
                <span class="reps-status-dot ${r.mockLocationLocked || r.risk?.activeSos ? 'bad' : shiftOn ? 'on' : 'off'}"></span>
                <span>${r.mockLocationLocked ? 'موقع وهمي — البيع موقوف' : shiftOn ? `يعمل الآن منذ ${hm(r.activeShift.startedAt)}` : 'متوقف'}</span>
                · ${r.code}
              </div>
              <div class="rep-meta-line">${r.vehicle || 'بدون مركبة'} · عمولة ${num(r.commissionRate)}% · خصم أقصى ${num(r.maxDiscountPercent)}%</div>
            </div>
            <span class="spacer"></span>
            <span class="small" style="color:${riskColor(score)};font-weight:600">خطر ${num(score)}</span>
          </div>
          <div class="rep-metrics">
            <div class="rep-m"><small>المتبقي (سليم)</small><b class="mono">${num(r.stockTotals.remainingGood)}</b></div>
            <div class="rep-m"><small>المباع</small><b class="mono">${num(r.stockTotals.sold)}</b></div>
            <div class="rep-m"><small>التالف</small><b class="mono" style="color:${r.stockTotals.remainingDamaged > 0 ? 'var(--bad,#dc2626)' : 'inherit'}">${num(r.stockTotals.remainingDamaged)}</b></div>
            <div class="rep-m"><small>مبيعات الفترة</small><b class="mono">${num(r.metrics.salesTotal)}</b></div>
            <div class="rep-m"><small>الكاش المتوقع</small><b class="mono">${num(r.metrics.expectedCash)}</b></div>
            <div class="rep-m"><small>العمولة</small><b class="mono">${num(r.metrics.commissionDue)}</b></div>
          </div>
          <div class="rep-meta-line">الجهاز: ${isBound ? safeHtml`<b>${devLabel || 'مربوط'}</b>` : 'غير مربوط'}${r.lastLocation ? safeHtml` · <a href="${safeUrl(osmLink(r.lastLocation))}" target="_blank" rel="noopener">آخر موقع</a>` : ''}${r.dailyTarget > 0 ? ` · الهدف: ${num(r.dailyTarget)}` : ''}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <button class="btn sm primary" type="button" data-inv="${r.id}">العهدة</button>
            <button class="btn sm" type="button" data-settle="${r.id}">تسوية</button>
            <button class="btn sm" type="button" data-pair="${r.id}">ربط موبايل (QR)</button>
            ${isBound ? safeHtml`<button class="btn sm danger" type="button" data-revoke="${r.id}">إلغاء الجهاز</button>` : ''}
            <button class="btn sm" type="button" data-edit="${r.id}">تعديل</button>
          </div>
        </div>`;
        })}</div>`);
        body.querySelectorAll('[data-inv]').forEach((b) => (b.onclick = () => openInventoryModal(b.dataset.inv)));
        body.querySelectorAll('[data-settle]').forEach((b) => (b.onclick = () => openSettlementModal(b.dataset.settle)));
        body.querySelectorAll('[data-pair]').forEach((b) => (b.onclick = () => openPairingModal(dash.reps.find((x) => x.id === b.dataset.pair))));
        body.querySelectorAll('[data-revoke]').forEach((b) => (b.onclick = async () => {
          const rep = dash.reps.find((x) => x.id === b.dataset.revoke);
          const ok = await DK().confirmDialog(`هل تريد إلغاء ربط موبايل "${rep?.name || ''}" وإنهاء جلسته فورًا؟ (يُستخدم عند ضياع الموبايل أو تبديله)`);
          if (!ok) return;
          try {
            await api(`/api/reps/${b.dataset.revoke}/device/revoke`, { method: 'POST', body: {} });
            toast('تم إلغاء ربط الجهاز وإيقاف جلسته');
            await reload();
          } catch (err) { toast(err.message); }
        }));
        body.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => openRepForm(dash.reps.find((x) => x.id === b.dataset.edit))));
      } else if (activeTab === 'approvals') {
        const pendingCredits = (reqData.creditRequests || []).filter((x) => x.status === 'pending');
        const pendingReqs = (reqData.requests || []).filter((x) => x.status === 'requested');
        const pendingTrs = (reqData.transfers || []).filter((x) => x.status === 'requested');
        const pendingRets = (reqData.returns || []).filter((x) => x.status === 'pending_approval');

        setSafeHtml(body, safeHtml`<div class="stack" style="gap:16px">
          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">طلبات موافقة البيع الآجل (${num(pendingCredits.length)})</h3>
            ${pendingCredits.length ? pendingCredits.map((cr) => safeHtml`<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>${cr.repName} — ${cr.partyName || 'عميل'}</b><span class="spacer"></span><b class="mono">${num(cr.total)} ${cur()}</b></div>
              <div class="rep-meta-line">المبلغ الآجل: <b class="mono">${num(cr.creditAmount)}</b> · المقدم: <span class="mono">${num(cr.paid || 0)}</span> · ${dt(cr.createdAt)}${osmLink(cr.geo) ? safeHtml` · <a href="${safeUrl(osmLink(cr.geo))}" target="_blank" rel="noopener">موقع البيع</a>` : ''}</div>
              <div class="small">${(cr.items || []).map((it) => `${it.name || ''}: ${num(it.qty)} ${it.unit || ''}`).join(' · ')}</div>
              ${(cr.creditOverrideMessage || cr.creditWarning) ? safeHtml`<div class="reps-alert warn">${cr.creditOverrideMessage || cr.creditWarning}</div>` : ''}
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-cr="${cr.id}">اعتماد وإصدار الفاتورة الآجلة</button><button class="btn sm danger" type="button" data-rej-cr="${cr.id}">رفض</button></div>
            </div>`) : rawHtml('<p class="small muted" style="margin:0">لا توجد طلبات بيع آجل معلقة.</p>')}
          </div>

          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">طلبات بضاعة من المناديب (${num(pendingReqs.length)})</h3>
            ${pendingReqs.length ? pendingReqs.map((r) => safeHtml`<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>طلب #${num(r.no)} — ${r.repName}</b><span class="spacer"></span><span class="small muted">${dt(r.createdAt)}</span></div>
              <div class="small">${r.items.map((it) => `${it.name}: ${num(it.qty)} ${it.unit}`).join(' · ')}</div>
              ${r.note ? safeHtml`<div class="small muted">${r.note}</div>` : ''}
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-req="${r.id}">موافقة وصرف البضاعة</button><button class="btn sm danger" type="button" data-rej-req="${r.id}">رفض</button></div>
            </div>`) : rawHtml('<p class="small muted" style="margin:0">لا توجد طلبات بضاعة معلقة.</p>')}
          </div>

          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">طلبات تحويل بضاعة بين المناديب (${num(pendingTrs.length)})</h3>
            ${pendingTrs.length ? pendingTrs.map((tr) => safeHtml`<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>تحويل #${num(tr.no)}: من ${tr.fromRepName} إلى ${tr.toRepName}</b><span class="spacer"></span><span class="small muted">${dt(tr.createdAt)}</span></div>
              <div class="small">${tr.items.map((it) => `${it.name}: ${num(it.qty)} ${it.unit}`).join(' · ')}</div>
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-tr="${tr.id}">اعتماد التحويل</button><button class="btn sm danger" type="button" data-rej-tr="${tr.id}">رفض</button></div>
            </div>`) : rawHtml('<p class="small muted" style="margin:0">لا توجد طلبات تحويل معلقة.</p>')}
          </div>

          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">مرتجعات تالفة ومنتهية بانتظار الموافقة (${num(pendingRets.length)})</h3>
            ${pendingRets.length ? pendingRets.map((rt) => safeHtml`<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>مرتجع #${num(rt.no)} — ${rt.repName} (${rt.condition === 'expired' ? 'منتهي الصلاحية' : 'تالف'})</b><span class="spacer"></span><b class="mono">${num(rt.total)} ${cur()}</b></div>
              <div class="small">${rt.items.map((it) => `${it.name}: ${num(it.qty)} ${it.unit}`).join(' · ')}</div>
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-ret="${rt.id}">قبول المرتجع التالف</button><button class="btn sm danger" type="button" data-rej-ret="${rt.id}">رفض</button></div>
            </div>`) : rawHtml('<p class="small muted" style="margin:0">لا توجد مرتجعات تالفة معلقة.</p>')}
          </div>
        </div>`);

        body.querySelectorAll('[data-app-cr]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/credit-requests/${b.dataset.appCr}/approve`, { method: 'POST', body: {} }); toast('تم اعتماد الفاتورة الآجلة وخصم العهدة'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-cr]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('اكتب سبب رفض البيع الآجل:', '', { title: 'رفض البيع الآجل' });
          if (reason === null) return;
          try { await api(`/api/reps/credit-requests/${b.dataset.rejCr}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض طلب البيع الآجل'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-app-req]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/requests/${b.dataset.appReq}/approve`, { method: 'POST', body: {} }); toast('تمت الموافقة وصرف البضاعة لعهدة المندوب'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-req]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('اكتب سبب رفض طلب البضاعة:', '', { title: 'رفض الطلب' });
          if (reason === null) return;
          try { await api(`/api/reps/requests/${b.dataset.rejReq}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض الطلب'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-app-tr]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/transfers/${b.dataset.appTr}/approve`, { method: 'POST', body: {} }); toast('تم اعتماد التحويل بين المندوبين'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-tr]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('سبب رفض التحويل:', '', { title: 'رفض التحويل' });
          if (reason === null) return;
          try { await api(`/api/reps/transfers/${b.dataset.rejTr}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض التحويل'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-app-ret]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/returns/${b.dataset.appRet}/approve`, { method: 'POST', body: {} }); toast('تم قبول المرتجع التالف وترحيله'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-ret]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('سبب رفض المرتجع التالف:', '', { title: 'رفض المرتجع' });
          if (reason === null) return;
          try { await api(`/api/reps/returns/${b.dataset.rejRet}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض المرتجع'); await reload(); } catch (e) { toast(e.message); }
        }));
      } else if (['live', 'day', 'risk', 'attendance', 'alerts', 'routes'].includes(activeTab)) {
        try {
          if (activeTab === 'live') await paintLiveMapTab(body);
          else if (activeTab === 'day') await paintDayMapTab(body);
          else if (activeTab === 'risk') await paintRiskTab(body);
          else if (activeTab === 'attendance') await paintAttendanceTab(body);
          else if (activeTab === 'alerts') await paintAlertsTab(body);
          else if (activeTab === 'routes') await paintRouteTab(body);
        } catch (err) {
          stopLiveTimer();
          setSafeHtml(body, safeHtml`<div class="card empty">
            <b>تعذر تحميل بيانات التبويب</b>
            <p class="small muted">${err?.message || 'حدث خطأ غير متوقع'}</p>
            <button class="btn sm primary" type="button" id="retryRepsTab">إعادة المحاولة</button>
          </div>`);
          body.querySelector('#retryRepsTab').onclick = () => paint();
        }
      } else if (activeTab === 'settlements') {
        if (!settlements.length) {
          setSafeHtml(body, rawHtml('<div class="card empty"><b>لا توجد تسويات مغلقة بعد.</b></div>'));
          return;
        }
        setSafeHtml(body, safeHtml`<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>#</th><th>المندوب</th><th>التاريخ</th><th>المبيعات</th><th>التحصيل الفعلي</th><th>المصروفات</th><th>العمولة</th><th>المسلّم</th><th>الفرق</th><th></th></tr></thead>
          <tbody>${settlements.map((s) => safeHtml`<tr>
            <td class="mono">${num(s.no)}</td>
            <td><b>${s.repName}</b></td>
            <td>${dt(s.closedAt)}</td>
            <td class="mono">${num(s.salesTotal)}</td>
            <td class="mono">${num(s.actualCashCollected)}</td>
            <td class="mono">${num(s.expensesTotal)}</td>
            <td class="mono">${num(s.commissionDue)}</td>
            <td class="mono">${num(s.actualCash)}</td>
            <td class="mono" style="color:${s.cashVariance < -0.01 ? 'var(--bad,#dc2626)' : 'inherit'}">${num(s.cashVariance)}</td>
            <td><button class="btn xs" type="button" data-print-st="${s.id}">طباعة السند</button></td>
          </tr>`)}</tbody>
        </table></div>`);
        body.querySelectorAll('[data-print-st]').forEach((b) => {
          b.onclick = () => printSettlementVoucher(settlements.find((x) => x.id === b.dataset.printSt));
        });
      } else if (activeTab === 'settings') {
        const s = dash.settings || {};
        setSafeHtml(body, safeHtml`<form id="repSettingsForm" class="card stack" style="gap:12px;max-width:720px">
          <h3 style="margin:0">السياسات والأمان لتطبيق المناديب</h3>
          <div class="rep-form-grid">
            <label class="field">نسبة العمولة الافتراضية من التحصيل (%)<input name="defaultCommissionRate" type="number" step="0.1" min="0" max="100" value="${s.defaultCommissionRate ?? 2}"></label>
            <label class="field">سقف الخصم الافتراضي (%)<input name="defaultMaxDiscountPercent" type="number" step="0.1" min="0" max="100" value="${s.defaultMaxDiscountPercent ?? 5}"></label>
          </div>
          <div class="reps-checks">
            <label><input type="checkbox" name="requireCreditApproval"${rawHtml(s.requireCreditApproval !== false ? ' checked' : '')}> اشتراط موافقة المالك قبل اعتماد أي بيع آجل من التطبيق</label>
            <label><input type="checkbox" name="blockMockLocation"${rawHtml(s.blockMockLocation !== false ? ' checked' : '')}> حظر البيع وتنبيه المالك فورًا عند اكتشاف موقع وهمي (Fake GPS)</label>
            <label><input type="checkbox" name="requireBoundDevice"${rawHtml(s.requireBoundDevice ? ' checked' : '')}> قفل صارم: منع حساب المندوب من العمل إلا من جهازه المربوط بـ QR</label>
            <label><input type="checkbox" name="requireSaleGeo"${rawHtml(s.requireSaleGeo ? ' checked' : '')}> اشتراط إرسال إحداثيات GPS مع كل فاتورة بيع (بما فيها العميل العابر)</label>
            <label><input type="checkbox" name="separateDamaged"${rawHtml(s.separateDamaged ? ' checked' : '')}> فصل المرتجعات التالفة والمنتهية في مخزن تالف مستقل افتراضيًا</label>
            <label><input type="checkbox" name="requireOwnerApprovalForDamaged"${rawHtml(s.requireOwnerApprovalForDamaged ? ' checked' : '')}> اشتراط موافقة المالك قبل قبول المرتجع التالف افتراضيًا</label>
            <label><input type="checkbox" name="strictVarianceLock"${rawHtml(s.strictVarianceLock ? ' checked' : '')}> تفعيل القفل الصارم للتسوية عند وجود فروقات غير مفسّرة افتراضيًا</label>
          </div>
          <button class="btn primary" type="submit" style="width:fit-content">حفظ السياسات</button>
        </form>`);
        body.querySelector('#repSettingsForm').onsubmit = async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try {
            await api('/api/reps/settings', {
              method: 'PUT',
              body: {
                defaultCommissionRate: Number(f.defaultCommissionRate.value),
                defaultMaxDiscountPercent: Number(f.defaultMaxDiscountPercent.value),
                requireCreditApproval: f.requireCreditApproval.checked,
                blockMockLocation: f.blockMockLocation.checked,
                requireBoundDevice: f.requireBoundDevice.checked,
                requireSaleGeo: f.requireSaleGeo.checked,
                separateDamaged: f.separateDamaged.checked,
                requireOwnerApprovalForDamaged: f.requireOwnerApprovalForDamaged.checked,
                strictVarianceLock: f.strictVarianceLock.checked,
              },
            });
            toast('تم حفظ سياسات المناديب');
            await reload();
          } catch (err) { toast(err.message); }
        };
      }
    }

    await reload();
  };
})();
