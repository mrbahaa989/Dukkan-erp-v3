/* Dukkan ERP — Field Sales Reps secondary tabs & printable vouchers */
(function () {
  'use strict';
  const DK = () => window.DK;
  const api = (...a) => DK().api(...a);
  const num = (n) => DK().num(n);
  const toast = (m) => DK().toast(m);
  const safeHtml = window.safeHtml;
  const rawHtml = window.rawHtml;
  const setSafeHtml = window.DK_SAFE.setHtml;
  const safeUrl = window.safeUrl;
  const cur = () => DK().B?.currency || 'ج.م';

  const dt = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' }); } catch { return String(iso); }
  };
  const hm = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }); } catch { return String(iso); }
  };
  const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const osmLink = (geo) => geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lng))
    ? `https://www.openstreetmap.org/?mlat=${encodeURIComponent(geo.lat)}&mlon=${encodeURIComponent(geo.lng)}#map=17/${encodeURIComponent(geo.lat)}/${encodeURIComponent(geo.lng)}`
    : '';
  const riskLabel = (score) => score >= 60 ? 'مرتفع' : score >= 25 ? 'متوسط' : 'منخفض';
  const riskColor = (score) => score >= 60 ? 'var(--bad,#dc2626)' : score >= 25 ? '#b45309' : 'var(--ok,#047857)';

  function printSettlementVoucher(s) {
    const pr = document.getElementById('print');
    if (!pr) return;
    pr.className = 'a4';
    const bName = DK().B?.businessName || 'Dukkan ERP';
    setSafeHtml(pr, safeHtml`<div dir="rtl" style="font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px">
        <div><h2 style="margin:0">${bName}</h2><div>سند تسوية عهدة مندوب مبيعات</div></div>
        <div style="text-align:left"><b>رقم التسوية: #${num(s.no)}</b><div>${dt(s.closedAt)}</div><div>المندوب: ${s.repName} (${s.repCode})</div></div>
      </div>
      <table>
        <thead><tr><th>البيان</th><th>المبلغ (${cur()})</th></tr></thead>
        <tbody>
          <tr><td>إجمالي المبيعات (${num(s.invoicesCount)} فاتورة)</td><td class="mono">${num(s.salesTotal)}</td></tr>
          <tr><td>المبيعات النقدية</td><td class="mono">${num(s.cashSales)}</td></tr>
          <tr><td>المبيعات الآجلة</td><td class="mono">${num(s.creditSales)}</td></tr>
          <tr><td>تحصيلات مديونيات العملاء (نقدي)</td><td class="mono">${num(s.collectionsCash)}</td></tr>
          <tr><td>المرتجعات النقدية المخصومة</td><td class="mono">-${num(s.cashReturns)}</td></tr>
          <tr><td><b>إجمالي التحصيل النقدي الفعلي</b></td><td class="mono"><b>${num(s.actualCashCollected)}</b></td></tr>
          <tr><td>مصروفات الطريق</td><td class="mono">-${num(s.expensesTotal)}</td></tr>
          <tr><td>العمولة المستحقة (${num(s.commissionRate)}%) — ${s.commissionPaidNow ? 'صُرفت نقدًا' : 'مرصودة للمندوب'}</td><td class="mono">${num(s.commissionDue)}</td></tr>
          <tr><td><b>الكاش المطلوب توريده</b></td><td class="mono"><b>${num(s.expectedCash)}</b></td></tr>
          <tr><td>الكاش المسلّم فعليًا</td><td class="mono">${num(s.actualCash)}</td></tr>
          <tr><td><b>فرق الكاش (عجز / زيادة)</b></td><td class="mono"><b>${num(s.cashVariance)}</b></td></tr>
        </tbody>
      </table>
      ${s.returnedItems?.length ? safeHtml`<h3>البضاعة المرتجعة للمخزن</h3><table><thead><tr><th>الصنف</th><th>الكمية</th><th>الحالة</th></tr></thead><tbody>${s.returnedItems.map((it) => safeHtml`<tr><td>${it.name}</td><td class="mono">${num(it.qty)} ${it.unit || ''}</td><td>${it.bucket === 'damaged' ? 'تالف/منتهي' : 'سليم'}</td></tr>`)}</tbody></table>` : ''}
      ${s.stockVariances?.length ? safeHtml`<h3>فروقات الجرد</h3><table><thead><tr><th>الصنف</th><th>دفتري</th><th>فعلي</th><th>الفرق</th></tr></thead><tbody>${s.stockVariances.map((v) => safeHtml`<tr><td>${v.name}</td><td class="mono">${num(v.bookQty)}</td><td class="mono">${num(v.countedQty)}</td><td class="mono">${num(v.variance)}</td></tr>`)}</tbody></table>` : ''}
      ${s.note ? safeHtml`<p><b>ملاحظات المراجعة:</b> ${s.note}</p>` : ''}
      <div style="display:flex;justify-content:space-between;margin-top:40px">
        <div>توقيع المندوب: ________________________</div>
        <div>توقيع المالك / المحاسب: ________________________</div>
      </div>
    </div>`);
    window.print();
  }

  function printInventorySheet(rep, items) {
    const pr = document.getElementById('print');
    if (!pr) return;
    pr.className = 'a4';
    setSafeHtml(pr, safeHtml`<div dir="rtl" style="font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif">
      <h2 style="margin:0 0 4px">كشف عهدة المندوب: ${rep.name} (${rep.code})</h2>
      <div style="font-size:12px;margin-bottom:12px">${DK().B?.businessName || ''} · ${dt(new Date().toISOString())}</div>
      <table>
        <thead><tr><th>الصنف</th><th>الوحدة</th><th>المستلم</th><th>المباع</th><th>مرتجع سليم</th><th>تالف</th><th>محوّل</th><th>المتبقي سليم</th><th>المتبقي تالف</th></tr></thead>
        <tbody>${items.map((it) => safeHtml`<tr><td>${it.name}</td><td>${it.unit}</td><td class="mono">${num(it.received)}</td><td class="mono">${num(it.sold)}</td><td class="mono">${num(it.returnedGood)}</td><td class="mono">${num(it.returnedDamaged)}</td><td class="mono">${num(it.transferredIn - it.transferredOut)}</td><td class="mono"><b>${num(it.remainingGood)}</b></td><td class="mono">${num(it.remainingDamaged)}</td></tr>`)}</tbody>
      </table>
    </div>`);
    window.print();
  }

  async function paintRouteTab(container, ctx) {
    const dash = ctx.getDash();
    if (!dash.reps.length) {
      setSafeHtml(container, rawHtml('<div class="card empty"><b>أضف مندوبًا أولًا لتعيين خط السير.</b></div>'));
      return;
    }
    const routeRepId = ctx.getSelectedRouteRepId();
    const routeData = await api(`/api/reps/${routeRepId}/route`);
    const assignedIds = new Set((routeData.stops || []).map((s) => s.id));
    const allCustomers = dash.customers || [];

    setSafeHtml(container, safeHtml`<div class="stack" style="gap:14px">
      <div class="row" style="align-items:center;flex-wrap:wrap;gap:10px">
        <label class="field" style="min-width:240px;margin:0">اختيار المندوب<select id="rtRepSel">${dash.reps.map((r) => safeHtml`<option value="${r.id}"${rawHtml(r.id === routeRepId ? ' selected' : '')}>${r.name} (${r.code})</option>`)}</select></label>
        <span class="spacer"></span>
        <span class="small muted">عملاء خط السير: <b>${num((routeData.stops || []).length)}</b> · زيارات مسجلة: <b>${num((routeData.visits || []).length)}</b></span>
      </div>
      <div class="grid2" style="gap:14px;align-items:start">
        <div class="card stack" style="gap:10px">
          <h3 style="margin:0">تخصيص العملاء للمندوب</h3>
          ${allCustomers.length ? allCustomers.map((c) => safeHtml`<label class="row" style="padding:6px 0;border-bottom:1px solid var(--line);cursor:pointer;gap:8px">
            <input type="checkbox" data-assign-cid="${c.id}"${rawHtml(assignedIds.has(c.id) ? ' checked' : '')}>
            <span><b>${c.name}</b> <span class="small muted">· ${c.phone || 'بدون هاتف'} · رصيد: ${num(c.balance)}</span></span>
          </label>`) : rawHtml('<p class="small muted">لا يوجد عملاء مسجلون بعد. يمكن للمندوب إضافة عملاء مباشرة من موبايله.</p>')}
        </div>
        <div class="card stack" style="gap:10px">
          <h3 style="margin:0">آخر الزيارات الميدانية</h3>
          ${(routeData.visits || []).length ? (routeData.visits || []).slice(0, 20).map((v) => {
            const outLabel = v.outcome === 'sale' ? 'تم بيع' : v.outcome === 'collection' ? 'تحصيل' : v.outcome === 'return' ? 'مرتجع' : `عدم بيع (${v.reason})`;
            const mapUrl = osmLink(v.geo);
            return safeHtml`<div style="padding:8px 0;border-bottom:1px solid var(--line)">
              <div class="row"><b>${v.partyName}</b><span class="spacer"></span><span class="small">${outLabel}</span></div>
              <div class="rep-meta-line">${dt(v.createdAt)}${v.note ? ` · ${v.note}` : ''}${mapUrl ? safeHtml` · <a href="${safeUrl(mapUrl)}" target="_blank" rel="noopener">عرض على الخريطة</a>` : ''}</div>
            </div>`;
          }) : rawHtml('<p class="small muted">لا توجد زيارات مسجلة لهذا المندوب حتى الآن.</p>')}
        </div>
      </div>
    </div>`);

    container.querySelector('#rtRepSel').onchange = (e) => { ctx.setSelectedRouteRepId(e.target.value); ctx.paint(); };
    container.querySelectorAll('[data-assign-cid]').forEach((cb) => {
      cb.onchange = async () => {
        try {
          await api(`/api/reps/${ctx.getSelectedRouteRepId()}/customers`, { method: 'POST', body: { partyId: cb.dataset.assignCid, assigned: cb.checked } });
          toast(cb.checked ? 'تم إضافة العميل لخط السير' : 'تم إزالة العميل من خط السير');
          await ctx.reload();
        } catch (err) {
          cb.checked = !cb.checked;
          toast(err.message);
        }
      };
    });
  }

  async function paintLiveMapTab(container, ctx) {
    setSafeHtml(container, safeHtml`<div class="stack" style="gap:12px">
      <div class="row" style="align-items:center;flex-wrap:wrap;gap:8px">
        <div class="reps-legend">
          <span><i style="background:#059669"></i> في يوم العمل</span>
          <span><i style="background:#64748b"></i> خارج العمل</span>
          <span><i style="background:#dc2626"></i> طوارئ / موقع وهمي</span>
        </div>
        <span class="spacer"></span>
        <label class="small row" style="gap:5px;cursor:pointer;white-space:nowrap"><input type="checkbox" id="liveAutoCb"${rawHtml(ctx.getLiveAutoRefresh() ? ' checked' : '')}> تحديث تلقائي (30 ث)</label>
        <button class="btn sm" type="button" id="refreshLiveMap">تحديث الموقع الآن</button>
      </div>
      <div id="liveMapCanvas"></div>
      <div id="liveSosBox"></div>
      <div id="liveRepsTable"></div>
    </div>`);
    const data = await api('/api/reps/map/live');
    const liveReps = data.reps || [];
    const markers = liveReps.filter((r) => r.lastLocation).map((r) => ({
      lat: r.lastLocation.lat,
      lng: r.lastLocation.lng,
      label: r.name,
      short: String(r.name || '?').trim().slice(0, 1),
      color: (r.hasActiveSos || r.mockLocationLocked) ? '#dc2626' : (r.activeShift ? '#059669' : '#64748b'),
      title: `${r.name} (${r.code})`,
      subtitle: `${r.activeShift ? 'في يوم العمل منذ ' + hm(r.activeShift.startedAt) : 'خارج يوم العمل'} · آخر تحديث: ${dt(r.lastLocation.capturedAt || r.lastLocation.at)}${r.lastLocation.battery != null ? ` · البطارية ${r.lastLocation.battery}%` : ''}${r.mockLocationLocked ? ' · محظور بسبب موقع وهمي' : ''}`,
    }));
    window.DKOsmMap?.render(container.querySelector('#liveMapCanvas'), { markers, fit: true });

    const sosActive = data.sosActive || [];
    if (sosActive.length) {
      setSafeHtml(container.querySelector('#liveSosBox'), safeHtml`<div class="reps-alerts">${sosActive.map((s) => safeHtml`<div class="reps-alert bad">
        <span style="flex:1"><b>نداء طوارئ نشط — ${s.repName}</b> · ${dt(s.createdAt)}${s.note ? ` · ${s.note}` : ''}${osmLink(s.geo) ? safeHtml` · <a href="${safeUrl(osmLink(s.geo))}" target="_blank" rel="noopener">فتح الموقع</a>` : ''}</span>
        <button class="btn sm danger" type="button" data-res-sos="${s.id}">إنهاء حالة الطوارئ</button>
      </div>`)}</div>`);
      container.querySelectorAll('[data-res-sos]').forEach((b) => (b.onclick = async () => {
        await api(`/api/reps/sos/${b.dataset.resSos}/resolve`, { method: 'POST', body: {} });
        toast('تم إغلاق تنبيه الطوارئ');
        paintLiveMapTab(container, ctx);
      }));
    }

    setSafeHtml(container.querySelector('#liveRepsTable'), liveReps.length
      ? safeHtml`<div class="reps-tbl-wrap"><table class="reps-tbl">
        <thead><tr><th>المندوب</th><th>الحالة</th><th>آخر تحديث GPS</th><th>البطارية</th><th>موقع وهمي</th><th></th></tr></thead>
        <tbody>${liveReps.map((r) => safeHtml`<tr>
          <td><b>${r.name}</b> <span class="muted small">(${r.code})</span></td>
          <td><span class="reps-status-dot ${r.hasActiveSos || r.mockLocationLocked ? 'bad' : r.activeShift ? 'on' : 'off'}"></span> ${r.activeShift ? 'يعمل الآن' : 'متوقف'}</td>
          <td>${r.lastLocation ? dt(r.lastLocation.capturedAt || r.lastLocation.at) : 'لا توجد إشارة بعد'}</td>
          <td class="mono">${r.lastLocation?.battery != null ? `${num(r.lastLocation.battery)}%` : '—'}</td>
          <td style="color:${r.mockLocationLocked ? 'var(--bad,#dc2626)' : 'inherit'}">${r.mockLocationLocked ? 'مكتشف (موقوف)' : 'سليم'}</td>
          <td>${r.lastLocation ? safeHtml`<a class="small" href="${safeUrl(osmLink(r.lastLocation))}" target="_blank" rel="noopener">خريطة</a>` : '—'}</td>
        </tr>`)}</tbody>
      </table></div>`
      : rawHtml('<div class="card empty"><b>لا يوجد مندوبون نشطون.</b></div>'));

    container.querySelector('#refreshLiveMap').onclick = () => paintLiveMapTab(container, ctx).catch((e) => toast(e.message));
    const syncLiveTimer = () => {
      ctx.stopLiveTimer();
      if (!ctx.getLiveAutoRefresh()) return;
      ctx.setLiveTimer(setInterval(() => {
        const canvas = container.querySelector('#liveMapCanvas');
        if (!canvas || !document.body.contains(canvas) || ctx.getActiveTab() !== 'live') {
          ctx.stopLiveTimer();
          return;
        }
        paintLiveMapTab(container, ctx).catch(() => {});
      }, 30000));
    };
    const autoCb = container.querySelector('#liveAutoCb');
    if (autoCb) {
      autoCb.onchange = () => {
        ctx.setLiveAutoRefresh(autoCb.checked);
        syncLiveTimer();
        toast(autoCb.checked ? 'تم تفعيل التحديث التلقائي كل 30 ثانية' : 'تم إيقاف التحديث التلقائي');
      };
    }
    syncLiveTimer();
  }

  async function paintDayMapTab(container, ctx) {
    const dash = ctx.getDash();
    const dayMapRepId = ctx.getDayMapRepId();
    const dayMapDate = ctx.getDayMapDate();
    setSafeHtml(container, safeHtml`<div class="stack" style="gap:12px">
      <div class="row" style="align-items:end;flex-wrap:wrap;gap:10px">
        <label class="field" style="min-width:200px;margin:0">المندوب<select id="dmRepSel"><option value="">كل المناديب</option>${dash.reps.map((r) => safeHtml`<option value="${r.id}"${rawHtml(r.id === dayMapRepId ? ' selected' : '')}>${r.name} (${r.code})</option>`)}</select></label>
        <label class="field" style="min-width:170px;margin:0">اليوم<input id="dmDate" type="date" value="${dayMapDate}"></label>
        <button class="btn sm primary" type="button" id="dmLoadBtn" style="min-height:40px">عرض</button>
        <span class="spacer"></span>
        <div class="reps-legend">
          <span><i style="background:#059669"></i> فاتورة بيع</span>
          <span><i style="background:#2563eb"></i> زيارة</span>
          <span><i style="background:#dc2626"></i> طوارئ SOS</span>
        </div>
      </div>
      <div id="dayMapCanvas"></div>
      <div id="daySalesList"></div>
    </div>`);
    const q = new URLSearchParams({ date: dayMapDate });
    if (dayMapRepId) q.set('repId', dayMapRepId);
    const res = await api(`/api/reps/map/day?${q.toString()}`);

    const polylines = [];
    const trackByRep = new Map();
    for (const pt of (res.track || [])) {
      if (!trackByRep.has(pt.repId)) trackByRep.set(pt.repId, []);
      trackByRep.get(pt.repId).push({ lat: pt.lat, lng: pt.lng });
    }
    const routeColors = ['#059669', '#0284c7', '#7c3aed', '#b45309'];
    let ci = 0;
    for (const pts of trackByRep.values()) {
      if (pts.length >= 2) polylines.push({ color: routeColors[ci++ % routeColors.length], points: pts });
    }

    const markers = [];
    for (const s of (res.sales || [])) {
      if (!s.geo) continue;
      markers.push({
        lat: s.geo.lat, lng: s.geo.lng, color: '#059669', short: 'ب',
        label: `#${s.no} · ${num(s.total)}`,
        title: `فاتورة #${s.no} — ${s.customer}`,
        subtitle: `${s.repName || ''} · ${hm(s.at)} · ${num(s.total)} ${cur()} (${s.method === 'credit' ? 'آجل' : s.method === 'cash' ? 'نقدي' : 'تحويل'})${s.distanceFromCustomerM != null ? ` · بُعد ${num(s.distanceFromCustomerM)} م` : ''}`,
      });
    }
    for (const v of (res.visits || [])) {
      if (!v.geo) continue;
      markers.push({
        lat: v.geo.lat, lng: v.geo.lng, color: '#2563eb', short: 'ز', showLabel: false,
        label: v.partyName,
        title: `زيارة: ${v.partyName}`,
        subtitle: `${v.repName || ''} · ${hm(v.at)} · ${v.outcome === 'no_sale' ? `عدم بيع: ${v.reason}` : v.outcome}`,
      });
    }
    for (const e of (res.sos || [])) {
      if (!e.geo) continue;
      markers.push({
        lat: e.geo.lat, lng: e.geo.lng, color: '#dc2626', short: '!',
        label: `طوارئ ${e.repName}`,
        title: `نداء طوارئ — ${e.repName}`,
        subtitle: `${hm(e.createdAt)}${e.note ? ' · ' + e.note : ''}`,
      });
    }

    window.DKOsmMap?.render(container.querySelector('#dayMapCanvas'), { markers, polylines, fit: true });

    const sales = res.sales || [];
    setSafeHtml(container.querySelector('#daySalesList'), safeHtml`<div class="card stack" style="gap:8px">
      <h3 style="margin:0">فواتير يوم ${dayMapDate} (${num(sales.length)}) · نقاط المسار: ${num((res.track || []).length)}</h3>
      ${sales.length ? safeHtml`<div class="reps-tbl-wrap"><table class="reps-tbl">
        <thead><tr><th>#</th><th>الوقت</th><th>المندوب</th><th>العميل</th><th>الإجمالي</th><th>الدفع</th><th>الموقع</th></tr></thead>
        <tbody>${sales.map((s) => safeHtml`<tr>
          <td class="mono">${num(s.no)}</td>
          <td>${hm(s.at)}</td>
          <td>${s.repName || '—'}</td>
          <td>${s.customer}</td>
          <td class="mono">${num(s.total)}</td>
          <td>${s.method === 'credit' ? 'آجل' : s.method === 'cash' ? 'نقدي' : 'تحويل'}</td>
          <td>${s.geo ? safeHtml`<a href="${safeUrl(osmLink(s.geo))}" target="_blank" rel="noopener">عرض (${s.distanceFromCustomerM != null ? `${num(s.distanceFromCustomerM)}م` : 'مسجل'})</a>` : rawHtml('<span class="muted">بدون GPS</span>')}</td>
        </tr>`)}</tbody>
      </table></div>` : rawHtml('<p class="small muted" style="margin:0">لا توجد مبيعات مسجلة في هذا اليوم.</p>')}
    </div>`);

    container.querySelector('#dmLoadBtn').onclick = () => {
      ctx.setDayMapRepId(container.querySelector('#dmRepSel').value);
      ctx.setDayMapDate(container.querySelector('#dmDate').value || todayIso());
      paintDayMapTab(container, ctx);
    };
  }

  async function paintRiskTab(container) {
    const res = await api('/api/reps/risk');
    const items = res.items || [];
    const events = res.events || [];
    const KIND_LABELS = {
      mock_location: 'موقع وهمي (Fake GPS)',
      device_mismatch: 'محاولة من جهاز غير مربوط',
      impossible_jump: 'قفزة موقع غير منطقية',
      far_from_customer: 'بيع بعيد عن العميل',
      damaged_return: 'مرتجع تالف',
      cash_shortage: 'عجز كاش',
    };
    setSafeHtml(container, safeHtml`<div class="stack" style="gap:14px">
      ${items.length ? safeHtml`<div class="reps-tbl-wrap"><table class="reps-tbl">
        <thead><tr><th>المندوب</th><th>درجة الخطر</th><th>المستوى</th><th>أبرز المؤشرات</th></tr></thead>
        <tbody>${items.map((it) => safeHtml`<tr>
          <td><b>${it.repName}</b>${it.activeSos ? rawHtml(' · <b style="color:#dc2626">طوارئ نشطة</b>') : ''}</td>
          <td class="mono"><b>${num(it.score)}</b>/100<span class="reps-risk-bar"><b style="width:${Math.min(100, it.score)}%;background:${riskColor(it.score)}"></b></span></td>
          <td style="color:${riskColor(it.score)};font-weight:600">${riskLabel(it.score)}</td>
          <td style="white-space:normal;min-width:260px">${(it.reasons || []).length ? it.reasons.join(' · ') : rawHtml('<span class="muted">لا توجد مؤشرات مريبة</span>')}</td>
        </tr>`)}</tbody>
      </table></div>` : rawHtml('<div class="card empty"><b>لا توجد بيانات رصد بعد.</b></div>')}

      <div class="card stack" style="gap:8px">
        <h3 style="margin:0">سجل الأحداث المرصودة (${num(events.length)})</h3>
        ${events.length ? safeHtml`<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>الوقت</th><th>المندوب</th><th>النوع</th><th>التفاصيل</th><th>الموقع</th></tr></thead>
          <tbody>${events.slice(0, 60).map((ev) => safeHtml`<tr>
            <td>${dt(ev.at)}</td>
            <td>${ev.repName || '—'}</td>
            <td>${KIND_LABELS[ev.kind] || ev.kind || 'حدث'}</td>
            <td style="white-space:normal;min-width:240px">${ev.message || ''}</td>
            <td>${osmLink(ev.geo) ? safeHtml`<a href="${safeUrl(osmLink(ev.geo))}" target="_blank" rel="noopener">خريطة</a>` : '—'}</td>
          </tr>`)}</tbody>
        </table></div>` : rawHtml('<p class="small muted" style="margin:0">لا توجد أحداث أمنية أو مخالفات مسجلة.</p>')}
      </div>
    </div>`);
  }

  async function paintAttendanceTab(container, ctx) {
    const dash = ctx.getDash();
    const attRepId = ctx.getAttRepId();
    const attDate = ctx.getAttDate();
    const q = new URLSearchParams();
    if (attRepId) q.set('repId', attRepId);
    if (attDate) q.set('date', attDate);
    const res = await api(`/api/reps/attendance?${q.toString()}`);
    const shifts = res.shifts || [];
    setSafeHtml(container, safeHtml`<div class="stack" style="gap:12px">
      <div class="row" style="align-items:end;flex-wrap:wrap;gap:10px">
        <label class="field" style="min-width:200px;margin:0">المندوب<select id="attRepSel"><option value="">الكل</option>${dash.reps.map((r) => safeHtml`<option value="${r.id}"${rawHtml(r.id === attRepId ? ' selected' : '')}>${r.name}</option>`)}</select></label>
        <label class="field" style="min-width:170px;margin:0">التاريخ<input id="attDate" type="date" value="${attDate}"></label>
        <button class="btn sm primary" type="button" id="attFilterBtn" style="min-height:40px">تصفية</button>
        ${attDate || attRepId ? rawHtml('<button class="btn sm" type="button" id="attClearBtn" style="min-height:40px">مسح</button>') : ''}
      </div>
      ${shifts.length ? safeHtml`<div class="reps-tbl-wrap"><table class="reps-tbl">
        <thead><tr><th>التاريخ</th><th>المندوب</th><th>بدأت</th><th>انتهت</th><th>المدة</th><th>الفواتير</th><th>المبيعات</th><th>الموقع</th></tr></thead>
        <tbody>${shifts.map((s) => safeHtml`<tr>
          <td class="mono">${s.date}</td>
          <td><b>${s.repName}</b></td>
          <td>${hm(s.startedAt)}</td>
          <td>${s.endedAt ? hm(s.endedAt) : rawHtml('<b style="color:#059669">يعمل الآن</b>')}</td>
          <td class="mono">${s.durationMinutes != null ? `${num(s.durationMinutes)} د` : '—'}</td>
          <td class="mono">${num(s.salesCount || 0)}</td>
          <td class="mono">${num(s.salesTotal || 0)}</td>
          <td>${osmLink(s.startGeo) ? safeHtml`<a href="${safeUrl(osmLink(s.startGeo))}" target="_blank" rel="noopener">البداية</a>` : '—'}${osmLink(s.endGeo) ? safeHtml` · <a href="${safeUrl(osmLink(s.endGeo))}" target="_blank" rel="noopener">النهاية</a>` : ''}</td>
        </tr>`)}</tbody>
      </table></div>` : rawHtml('<div class="card empty"><b>لا توجد ورديات حضور مسجلة.</b></div>')}
    </div>`);
    container.querySelector('#attFilterBtn').onclick = () => {
      ctx.setAttRepId(container.querySelector('#attRepSel').value);
      ctx.setAttDate(container.querySelector('#attDate').value);
      paintAttendanceTab(container, ctx);
    };
    const clr = container.querySelector('#attClearBtn');
    if (clr) clr.onclick = () => {
      ctx.setAttRepId('');
      ctx.setAttDate('');
      paintAttendanceTab(container, ctx);
    };
  }

  async function paintAlertsTab(container) {
    const res = await api('/api/reps/alerts');
    const alerts = res.alerts || [];
    setSafeHtml(container, safeHtml`<div class="stack" style="gap:8px">
      ${alerts.length ? alerts.map((al) => safeHtml`<div class="reps-alert ${al.severity === 'bad' ? 'bad' : al.severity === 'warn' ? 'warn' : ''}">
        <span style="flex:1"><b>${al.kind === 'sos' ? 'طوارئ: ' : al.kind === 'mock_location' ? 'موقع وهمي: ' : ''}</b>${al.message}${osmLink(al.geo) ? safeHtml` · <a href="${safeUrl(osmLink(al.geo))}" target="_blank" rel="noopener">خريطة</a>` : ''}</span>
        <span class="xs muted">${dt(al.at)}</span>
        ${!al.read ? safeHtml`<button class="btn xs" type="button" data-ra="${al.id}">تمت القراءة</button>` : rawHtml('<span class="xs muted">مقروء</span>')}
      </div>`) : rawHtml('<div class="card empty"><b>لا توجد تنبيهات.</b></div>')}
    </div>`);
    container.querySelectorAll('[data-ra]').forEach((b) => (b.onclick = async () => {
      await api(`/api/reps/alerts/${b.dataset.ra}/read`, { method: 'POST', body: {} });
      await paintAlertsTab(container);
    }));
  }

  window.DK_REPS_TABS = {
    dt,
    hm,
    todayIso,
    osmLink,
    riskLabel,
    riskColor,
    printSettlementVoucher,
    printInventorySheet,
    paintRouteTab,
    paintLiveMapTab,
    paintDayMapTab,
    paintRiskTab,
    paintAttendanceTab,
    paintAlertsTab,
  };
})();
