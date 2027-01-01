/* Dukkan ERP — Field Sales Rep App dialogs & printable/WhatsApp helpers */
(function () {
  'use strict';
  const DK = () => window.DK;
  const api = (...a) => DK().api(...a);
  const esc = (s) => DK().esc(s);
  const H = (...a) => (DK().html || window.safeHtml)(...a);
  const setHtml = (el, val) => (DK().setHtml || window.DK_SAFE.setHtml)(el, val);
  const num = (n) => DK().num(n);
  const money = (n) => DK().money(n);
  const toast = (m) => DK().toast(m);
  const cur = () => DK().B?.currency || 'ج.م';
  const native = () => window.DKRepNative;
  const LS_DEV_TOK = 'dukkan_rep_device_token';

  function buildWhatsAppText(sale, repName) {
    const biz = DK().B?.businessName || 'Dukkan ERP';
    const lines = [
      `*${biz}*`,
      `فاتورة رقم: #${sale.no ?? 'أوفلاين'}`,
      repName ? `المندوبة: ${repName}` : '',
      sale.customer ? `العميل: ${sale.customer}` : '',
      '---',
      ...(sale.items || []).map((it) => `• ${it.name} (${num(it.qty)} ${it.unit || ''}) = ${num((Number(it.qty) || 0) * (Number(it.price) || 0))} ${cur()}`),
      '---',
      Number(sale.discount) > 0 ? `الخصم: ${num(sale.discount)} ${cur()}` : '',
      `*الإجمالي: ${num(sale.total)} ${cur()}*`,
      sale.method === 'credit' ? `المدفوع: ${num(sale.paid || 0)} | المتبقي آجل: ${num(sale.creditAmount || 0)}` : `طريقة الدفع: ${sale.method === 'cash' ? 'نقدي' : sale.method}`,
      'شكرًا لتعاملكم معنا',
    ].filter(Boolean);
    return lines.join('\n');
  }

  function showPostSaleDialog(sale, rep, customerPhone = '', warnings = []) {
    const waText = buildWhatsAppText(sale, rep.name);
    const waUrl = DK().waLink(customerPhone, waText);
    const d = DK().dialog(`<div class="stack" style="gap:12px">
      <h2 style="margin:0">تم تسجيل الفاتورة #${esc(sale.no ?? 'أوفلاين')}</h2>
      ${warnings.length ? `<div class="rpa-warn">${warnings.map((w) => `<div>${esc(w)}</div>`).join('')}</div>` : ''}
      <div class="kpi"><small>الإجمالي</small><b class="mono">${money(sale.total)}</b><div class="rpa-meta">${sale.customer ? esc(sale.customer) + ' · ' : ''}${sale.method === 'credit' ? 'آجل — متبقي: ' + num(sale.creditAmount) : 'نقدي / مدفوع'}</div></div>
      <div class="grid2" style="gap:8px">
        <button class="btn primary rpa-row-btn" type="button" id="btPrintBtn">طباعة بلوتوث حرارية</button>
        <button class="btn rpa-row-btn" type="button" id="fbPrintBtn">طباعة 58mm</button>
      </div>
      ${waUrl ? `<a class="btn rpa-row-btn" href="${esc(waUrl)}" target="_blank" rel="noopener" style="text-align:center">إرسال الفاتورة عبر واتساب</a>` : `<button class="btn rpa-row-btn" type="button" id="waCopyBtn">نسخ ملخص واتساب</button>`}
      <button class="btn" type="button" data-close>إغلاق</button>
    </div>`);
    const meta = {
      businessName: DK().B?.businessName || 'Dukkan ERP',
      phone: DK().B?.phone || '',
      currency: cur(),
      repName: rep.name,
      saleId: sale.id && !String(sale.id).startsWith('offline-') ? sale.id : null,
      repId: rep.id,
    };
    d.querySelector('#btPrintBtn').onclick = async () => {
      if (native()?.isNative?.()) {
        try {
          const payload = meta.saleId ? { saleId: meta.saleId, printerMode: 'thermal58' } : { sale, printerMode: 'thermal58' };
          const escData = await api('/api/rep/print/escpos', { method: 'POST', body: payload });
          await native().printEscPos(escData.base64);
          toast('تمت الطباعة على طابعة البلوتوث');
          return;
        } catch (err) {
          toast(err?.message || 'تعذرت طباعة البلوتوث، جاري فتح بديل 58mm');
        }
      }
      const res = await window.DKBluetooth?.printInvoice(sale, meta);
      toast(res?.mode === 'bluetooth' ? `تمت الطباعة على ${res.device}` : 'تم فتح بديل الطباعة الحرارية 58mm');
    };
    d.querySelector('#fbPrintBtn').onclick = () => window.DKBluetooth?.printThermalFallback(sale, meta);
    const copyBtn = d.querySelector('#waCopyBtn');
    if (copyBtn) copyBtn.onclick = () => { navigator.clipboard?.writeText(waText); toast('تم نسخ ملخص الفاتورة للإرسال عبر واتساب'); };
  }

  function openPairingDialog(onSuccess) {
    const d = DK().dialog(`<form id="pairForm" class="stack" style="gap:10px">
      <div class="row" style="align-items:center"><h2 style="margin:0">ربط هذا الموبايل بحساب مندوبة</h2><span class="spacer"></span><button class="btn xs" type="button" data-close>إغلاق</button></div>
      <p class="small muted" style="margin:0">امسح رمز QR من لوحة صاحب المحل أو أدخل كود الربط المكوّن من 6 أرقام مع الرقم السري PIN.</p>
      <button class="btn sm" type="button" id="scanQrPairBtn">مسح QR بالكاميرا</button>
      <label class="field">كود الربط (6 أرقام)<input name="code" class="ltr mono" inputmode="numeric" pattern="\\d{6}" maxlength="6" required placeholder="123456"></label>
      <label class="field">الرقم السري PIN<input name="pin" type="password" class="ltr mono" inputmode="numeric" minlength="4" maxlength="8" required placeholder="****"></label>
      <div class="err small" id="pairErr"></div>
      <button class="btn primary rpa-row-btn" type="submit">تأكيد وربط الجهاز</button>
    </form>`);
    d.querySelector('#scanQrPairBtn').onclick = async () => {
      const raw = await native()?.scanQr?.();
      if (!raw) return toast('لم يتم التقاط QR — يمكنك إدخال الكود يدويًا');
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.c) d.querySelector('input[name="code"]').value = String(parsed.c).replace(/\D/g, '').slice(0, 6);
        else d.querySelector('input[name="code"]').value = String(raw).replace(/\D/g, '').slice(0, 6);
      } catch {
        d.querySelector('input[name="code"]').value = String(raw).replace(/\D/g, '').slice(0, 6);
      }
    };
    d.querySelector('#pairForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const errEl = d.querySelector('#pairErr');
      errEl.textContent = '';
      try {
        const dev = (await native()?.getDeviceInfo?.()) || {};
        const out = await api('/api/rep/pair/claim', {
          method: 'POST',
          body: {
            code: f.code.value.trim(),
            pin: f.pin.value.trim(),
            deviceLabel: dev.label || 'موبايل مندوبة',
            appVersion: dev.appVersion || 'web',
            deviceInfo: dev,
          },
        });
        if (out.deviceToken) {
          try { localStorage.setItem(LS_DEV_TOK, out.deviceToken); } catch { /* ignore */ }
        }
        d.close();
        toast(`تم ربط الجهاز بنجاح بحساب ${out.rep?.name || ''}`);
        if (onSuccess) await onSuccess();
      } catch (err) {
        errEl.textContent = err.message;
      }
    };
  }

  function openAddCustomerModal(ctx) {
    const d = DK().dialog(`<form id="repAddCust" class="stack" style="gap:10px">
      <h2 style="margin:0">إضافة عميل جديد</h2>
      <label class="field">اسم العميل / المحل<input name="name" required maxlength="120"></label>
      <label class="field">رقم الهاتف<input name="phone" class="ltr" required maxlength="30"></label>
      <label class="field">العنوان<input name="address" maxlength="200"></label>
      <div class="row" style="gap:8px;align-items:center">
        <button class="btn sm" type="button" id="grabGeoBtn">تحديد موقعي الحالي (GPS)</button>
        <span class="small muted" id="geoTxt">اختياري</span>
      </div>
      <div class="err small" id="rcErr"></div>
      <div class="row"><button class="btn primary rpa-row-btn" type="submit">حفظ العميل</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    let geo = null;
    d.querySelector('#grabGeoBtn').onclick = async () => {
      d.querySelector('#geoTxt').textContent = 'جاري تحديد الموقع...';
      geo = await ctx.getGeoWithMeta();
      d.querySelector('#geoTxt').textContent = geo ? `${geo.lat}, ${geo.lng}` : 'تعذر التقاط الموقع';
    };
    d.querySelector('#repAddCust').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        const res = await ctx.sendOrQueue('/api/rep/customers', 'rep-customer', {
          name: f.name.value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(), geo,
        }, 'تم حفظ العميل أوفلاين وسيُزامَن تلقائيًا');
        if (res.online && res.out?.party?.id) ctx.setSelectedCustomerId(res.out.party.id);
        d.close();
        toast('تم إضافة العميل لقائمتك');
        await ctx.reloadAndPaint();
      } catch (err) { d.querySelector('#rcErr').textContent = err.message; }
    };
  }

  function openCollectionModal(party, ctx) {
    const d = DK().dialog(`<form id="repColForm" class="stack" style="gap:10px">
      <h2 style="margin:0">تحصيل من ${esc(party.name)}</h2>
      <div class="rpa-meta">المديونية الحالية: <b class="mono">${num(party.balance)} ${esc(cur())}</b></div>
      <label class="field">المبلغ المحصّل<input name="amount" type="number" step="0.01" min="0.01" required value="${esc(Math.max(0, party.balance || 0))}"></label>
      <label class="field">طريقة التحصيل<select name="method"><option value="cash">نقدي (يُحتسب في العمولة)</option><option value="bank">تحويل / محفظة</option></select></label>
      <label class="field">ملاحظة<input name="note" maxlength="160"></label>
      <div class="err small" id="colErr"></div>
      <div class="row"><button class="btn primary rpa-row-btn" type="submit">تأكيد التحصيل</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    d.querySelector('#repColForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        await ctx.sendOrQueue('/api/rep/collections', 'rep-collection', {
          partyId: party.id, amount: Number(f.amount.value), method: f.method.value, note: f.note.value.trim(),
        }, 'تم حفظ التحصيل أوفلاين وسيُزامَن تلقائيًا');
        d.close();
        toast('تم تسجيل التحصيل بنجاح');
        await ctx.reloadAndPaint();
      } catch (err) { d.querySelector('#colErr').textContent = err.message; }
    };
  }

  function openNoSaleModal(party, ctx) {
    const state = ctx.getState();
    const reasons = state.noSaleReasons || ['المحل مغلق', 'لا يحتاج بضاعة حاليًا', 'سبب آخر'];
    const d = DK().dialog(`<form id="noSaleForm" class="stack" style="gap:10px">
      <h2 style="margin:0">تسجيل زيارة بدون بيع — ${esc(party.name)}</h2>
      <label class="field">سبب عدم البيع<select name="reason">${reasons.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select></label>
      <label class="field">ملاحظة<textarea name="note" rows="2" maxlength="200"></textarea></label>
      <div class="row"><button class="btn primary rpa-row-btn" type="submit">حفظ الزيارة مع الموقع</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    d.querySelector('#noSaleForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const geo = await ctx.getGeoWithMeta();
      try {
        await ctx.sendOrQueue('/api/rep/visits', 'rep-visit', {
          partyId: party.id, outcome: 'no_sale', reason: f.reason.value, note: f.note.value.trim(), geo,
        }, 'تم تسجيل الزيارة أوفلاين');
        d.close();
        toast('تم تسجيل الزيارة بنجاح');
        await ctx.reloadAndPaint();
      } catch (err) { toast(err.message); }
    };
  }

  function openStockRequestModal(isTransfer, ctx) {
    const state = ctx.getState();
    const catalog = ctx.getCatalog();
    const peers = state.peers || [];
    if (isTransfer && !peers.length) return toast('لا يوجد مندوبون آخرون للتحويل إليهم');
    const d = DK().dialog(`<form id="srForm" class="stack" style="gap:10px">
      <h2 style="margin:0">${isTransfer ? 'طلب تحويل بضاعة لمندوبة أخرى' : 'طلب بضاعة من المخزن الرئيسي'}</h2>
      ${isTransfer ? `<label class="field">المندوبة المستلِمة<select name="toRepId" required>${peers.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.code)})</option>`).join('')}</select></label>` : ''}
      <div id="srLines" class="stack" style="gap:6px"></div>
      <button class="btn sm" type="button" id="addSrLine">+ إضافة صنف</button>
      <label class="field">ملاحظة للمالك<input name="note" maxlength="200"></label>
      <div class="err small" id="srErr"></div>
      <div class="row"><button class="btn primary rpa-row-btn" type="submit">إرسال الطلب للموافقة</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`, true);
    const linesEl = d.querySelector('#srLines');
    const addLine = () => {
      const row = document.createElement('div');
      row.className = 'row';
      row.style.gap = '6px';
      setHtml(row, H`<select data-sr-pid style="flex:2">${catalog.map((p) => H`<option value="${p.id}">${p.name} (متاح: ${num(p.vanStock)})</option>`)}</select>
        <select data-sr-unit style="flex:1"></select>
        <input data-sr-qty type="number" step="0.001" min="0.001" value="1" style="width:80px">
        <button class="btn xs danger" type="button" data-rm>×</button>`);
      const pidSel = row.querySelector('[data-sr-pid]');
      const unitSel = row.querySelector('[data-sr-unit]');
      const syncUnits = () => {
        const prod = catalog.find((x) => x.id === pidSel.value);
        const opts = prod ? [{ name: prod.unit }, ...(prod.unitConversions || [])] : [{ name: 'قطعة' }];
        setHtml(unitSel, H`${opts.map((u) => H`<option value="${u.name}">${u.name}</option>`)}`);
      };
      pidSel.onchange = syncUnits;
      row.querySelector('[data-rm]').onclick = () => row.remove();
      syncUnits();
      linesEl.appendChild(row);
    };
    addLine();
    d.querySelector('#addSrLine').onclick = addLine;
    d.querySelector('#srForm').onsubmit = async (e) => {
      e.preventDefault();
      const items = [...linesEl.children].map((row) => ({
        productId: row.querySelector('[data-sr-pid]').value,
        unit: row.querySelector('[data-sr-unit]').value,
        qty: Number(row.querySelector('[data-sr-qty]').value),
      })).filter((it) => it.productId && it.qty > 0);
      if (!items.length) { d.querySelector('#srErr').textContent = 'أضف صنفًا واحدًا على الأقل'; return; }
      const f = e.currentTarget;
      try {
        if (isTransfer) {
          await ctx.sendOrQueue('/api/rep/transfers', 'rep-transfer', { toRepId: f.toRepId.value, items, note: f.note.value.trim() }, 'تم حفظ طلب التحويل أوفلاين');
        } else {
          await ctx.sendOrQueue('/api/rep/requests', 'rep-request', { items, note: f.note.value.trim() }, 'تم حفظ طلب البضاعة أوفلاين');
        }
        d.close();
        toast('تم إرسال الطلب للمالك للموافقة');
        await ctx.reloadAndPaint();
      } catch (err) { d.querySelector('#srErr').textContent = err.message; }
    };
  }

  function openReturnModal(prePartyId, ctx) {
    const state = ctx.getState();
    const catalog = ctx.getCatalog();
    const custs = state.customers || [];
    const d = DK().dialog(`<form id="retForm" class="stack" style="gap:10px">
      <h2 style="margin:0">تسجيل مرتجع من عميل</h2>
      <label class="field">العميل<select name="partyId"><option value="">بدون عميل محدد</option>${custs.map((c) => `<option value="${esc(c.id)}" ${c.id === prePartyId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <div class="grid2" style="gap:8px">
        <label class="field">حالة البضاعة<select name="condition"><option value="good">سليمة (تعود لعهدة البيع)</option><option value="damaged">تالفة (خانة التالف)</option><option value="expired">منتهية الصلاحية (خانة التالف)</option></select></label>
        <label class="field">رد القيمة<select name="refundMethod"><option value="cash">نقدي من العهدة</option><option value="credit">خصم من رصيد العميل</option></select></label>
      </div>
      <label class="field">الصنف<select name="productId" id="retPid">${catalog.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
      <div class="grid2" style="gap:8px">
        <label class="field">الوحدة<select name="unit" id="retUnit"></select></label>
        <label class="field">الكمية<input name="qty" type="number" step="0.001" min="0.001" value="1" required></label>
      </div>
      <label class="field">ملاحظة<input name="note" maxlength="200"></label>
      <div class="err small" id="retErr"></div>
      <div class="row"><button class="btn primary rpa-row-btn" type="submit">تسجيل المرتجع</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    const syncU = () => {
      const pr = catalog.find((x) => x.id === d.querySelector('#retPid').value);
      const opts = pr ? [{ name: pr.unit }, ...(pr.unitConversions || [])] : [{ name: 'قطعة' }];
      setHtml(d.querySelector('#retUnit'), H`${opts.map((u) => H`<option value="${u.name}">${u.name}</option>`)}`);
    };
    d.querySelector('#retPid').onchange = syncU;
    syncU();
    d.querySelector('#retForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        const res = await ctx.sendOrQueue('/api/rep/returns', 'rep-return', {
          partyId: f.partyId.value || null,
          condition: f.condition.value,
          refundMethod: f.refundMethod.value,
          items: [{ productId: f.productId.value, unit: f.unit.value, qty: Number(f.qty.value) }],
          note: f.note.value.trim(),
        }, 'تم حفظ المرتجع أوفلاين');
        d.close();
        toast(res.out?.repReturn?.status === 'pending_approval' ? 'تم رفع المرتجع التالف لموافقة المالك' : 'تم تسجيل المرتجع بنجاح');
        await ctx.reloadAndPaint();
      } catch (err) { d.querySelector('#retErr').textContent = err.message; }
    };
  }

  window.DK_REP_APP_VIEWS = {
    buildWhatsAppText,
    showPostSaleDialog,
    openPairingDialog,
    openAddCustomerModal,
    openCollectionModal,
    openNoSaleModal,
    openStockRequestModal,
    openReturnModal,
  };
})();
