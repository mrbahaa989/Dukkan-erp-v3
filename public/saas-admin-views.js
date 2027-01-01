/* Dukkan HQ — Modal dialogs for Fleet Command Console & SaaS Admin Portal */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  function showTokenModal(ctx, businessName, storeCode, token) {
    const { esc, showDialog, copyText } = ctx;
    const envSnippet = `HQ_SERVER_URL=${location.origin}\nHQ_INSTANCE_TOKEN=${token}\nHQ_HEARTBEAT_INTERVAL_MS=180000`;
    const d = showDialog(`<div class="stack" style="gap:12px">
      <h2 style="margin:0">تم تجهيز بيانات ربط النسخة</h2>
      <p class="small muted" style="margin:0">احفظ هذا الرمز الآن للعميل <b>${esc(businessName)}</b> (${esc(storeCode)})؛ لن يظهر مرة أخرى لأسباب أمنية.</p>
      <div class="copy"><pre class="mono ltr" style="margin:0">${esc(envSnippet)}</pre><button class="btn sm primary" type="button" id="cpEnvBtn">نسخ</button></div>
      <div class="row">
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>تم الحفظ</button>
      </div>
    </div>`);
    $('#cpEnvBtn', d).onclick = () => copyText(envSnippet, 'تم نسخ إعدادات الربط');
  }

  function openCreateInstanceModal(ctx, onDone) {
    const { api, showDialog } = ctx;
    const d = showDialog(`<form id="hqNewInstForm" class="stack" style="gap:12px">
      <h2 style="margin:0">تسجيل نسخة عميل جديدة</h2>
      <div class="grid2">
        <label class="field">اسم المحل / العميل<input name="businessName" required maxlength="100" placeholder="سوبر ماركت النور"></label>
        <label class="field">كود النسخة (فريد)<input name="storeCode" class="ltr" maxlength="40" placeholder="NOOR-01"></label>
      </div>
      <div class="grid2">
        <label class="field">اسم المسؤول<input name="ownerName" maxlength="100"></label>
        <label class="field">رقم الهاتف<input name="ownerPhone" class="ltr" maxlength="40"></label>
      </div>
      <div class="grid3">
        <label class="field">المدينة<input name="city" maxlength="80"></label>
        <label class="field">نوع التشغيل<select name="deploymentType">
          <option value="desktop">جهاز محل (EXE/محلي)</option>
          <option value="vps">سيرفر خاص (VPS)</option>
          <option value="local">شبكة محلية</option>
          <option value="cloud">سحابي</option>
        </select></label>
        <label class="field">الباقة<select name="plan">
          <option value="trial">تجريبية (14 يوم)</option>
          <option value="starter">البداية الذكية (1,200 ج)</option>
          <option value="scale" selected>النمو والسلاسل (4,500 ج)</option>
          <option value="enterprise">المؤسسات (15,000 ج)</option>
        </select></label>
      </div>
      <div class="grid2">
        <label class="field">مدة الصلاحية (أيام)<input name="validDays" type="number" min="1" max="3650" value="365"></label>
        <label class="field">فترة السماح بدون نت (أيام)<input name="graceDays" type="number" min="0" max="60" value="7"></label>
      </div>
      <label class="field">ملاحظات داخلية<textarea name="notes" rows="2" maxlength="500"></textarea></label>
      <div class="err" id="hqInstErr"></div>
      <div class="row">
        <button class="btn primary" type="submit">إنشاء وتوليد رمز الربط</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </form>`, true);

    $('#hqNewInstForm', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      $('#hqInstErr', d).textContent = '';
      try {
        const out = await api('/api/saas/admin/hq/instances', {
          method: 'POST',
          body: {
            businessName: f.businessName.value,
            storeCode: f.storeCode.value,
            ownerName: f.ownerName.value,
            ownerPhone: f.ownerPhone.value,
            city: f.city.value,
            deploymentType: f.deploymentType.value,
            plan: f.plan.value,
            validDays: Number(f.validDays.value || 365),
            graceDays: Number(f.graceDays.value || 7),
            notes: f.notes.value,
          },
        });
        d.close();
        showTokenModal(ctx, out.instance.businessName, out.instance.storeCode, out.token);
        onDone();
      } catch (err) {
        $('#hqInstErr', d).textContent = err.message;
      }
    };
  }

  async function openInstanceDetail(ctx, id, onChanged) {
    const { api, toast, showDialog, esc, num, money, relTime, fmtBytes, healthText, DEPLOY_LABELS, PLAN_LABELS } = ctx;
    let detail;
    try {
      detail = await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}`);
    } catch (err) {
      return toast(err.message);
    }
    const inst = detail.instance;
    const m = inst.metrics || {};
    const errs = Array.isArray(detail.errors) ? detail.errors : [];
    const daily = Array.isArray(detail.dailyMetrics) ? detail.dailyMetrics : [];

    const d = showDialog(`<div class="stack" style="gap:14px">
      <div class="row" style="align-items:flex-start;flex-wrap:wrap;gap:10px">
        <div>
          <h2 style="margin:0">${esc(inst.businessName)}</h2>
          <div class="small muted">${esc(inst.storeCode)} · ${esc(DEPLOY_LABELS[inst.deploymentType] || inst.deploymentType)} · ${esc(PLAN_LABELS[inst.plan] || inst.plan)}${inst.city ? ` · ${esc(inst.city)}` : ''}</div>
        </div>
        <span class="spacer"></span>
        <div>${healthText(inst)}</div>
      </div>

      <div class="grid4">
        <div class="kpi"><span class="lbl2">مبيعات اليوم</span><span class="val">${money(m.salesTodayTotal, m.currency || 'ج.م')}</span><span class="sub">${num(m.salesTodayCount)} فاتورة</span></div>
        <div class="kpi"><span class="lbl2">مبيعات الشهر</span><span class="val">${money(m.salesMonthTotal, m.currency || 'ج.م')}</span><span class="sub">${num(m.salesMonthCount)} فاتورة</span></div>
        <div class="kpi"><span class="lbl2">المنتجات / الموظفون</span><span class="val">${num(m.productsCount)}</span><span class="sub">${num(m.staffCount)} موظف · ${num(m.lowStockCount)} ناقص</span></div>
        <div class="kpi"><span class="lbl2">الأجهزة / قاعدة البيانات</span><span class="val">${num((m.activeSessions || 0) + (m.syncDevices || 0))}</span><span class="sub">${fmtBytes(m.dbBytes)} · ${esc(inst.appVersion || '—')}</span></div>
      </div>

      <div class="small muted" style="display:flex;flex-wrap:wrap;gap:14px">
        <span>آخر نبض: <b>${esc(relTime(inst.lastSeenAt))}</b></span>
        <span>الصلاحية: <b>${inst.expiresAt ? esc(String(inst.expiresAt).slice(0, 10)) : 'مفتوحة'}</b>${inst.daysLeft !== null ? ` (${num(inst.daysLeft)} ي)` : ''}</span>
        <span>زمن الاستجابة: <b>${m.avgLatencyMs ? `${num(m.avgLatencyMs)} ms` : '—'}</b></span>
        <span>المسؤول: <b>${esc(inst.ownerName || '—')}</b> ${esc(inst.ownerPhone || '')}</span>
      </div>

      <div class="card stack" style="gap:10px;background:var(--bg)">
        <strong class="small">تحكم عن بُعد في النسخة</strong>
        <div class="row" style="flex-wrap:wrap;gap:6px">
          <button class="btn sm" type="button" data-act="ext30">تمديد +30 يوم</button>
          <button class="btn sm" type="button" data-act="ext365">تمديد +سنة</button>
          <button class="btn sm" type="button" data-act="readonly">وضع قراءة فقط</button>
          <button class="btn sm primary" type="button" data-act="activate">تفعيل كامل</button>
          <button class="btn sm danger" type="button" data-act="kill">إيقاف فوري</button>
          <button class="btn sm" type="button" data-act="rotate">تدوير رمز الربط</button>
        </div>
        <form id="hqDirectMsg" class="row" style="gap:8px;flex-wrap:wrap">
          <input name="message" placeholder="إرسال تنبيه مباشر يظهر داخل نسخة العميل..." style="flex:1;min-width:220px" required>
          <button class="btn sm primary" type="submit">إرسال</button>
        </form>
      </div>

      ${errs.length ? `<div class="stack" style="gap:6px">
        <strong class="small">سجل الأعطال (${num(errs.filter((x) => !x.resolved).length)} مفتوح)</strong>
        <div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>الرسالة</th><th>المسار</th><th>التكرار</th><th>الحالة</th></tr></thead>
          <tbody>${errs.slice(0, 12).map((e) => `<tr>
            <td class="small">${esc(e.message)}</td>
            <td class="mono xs muted">${esc(e.route || '—')}</td>
            <td class="num small">${num(e.count)}</td>
            <td>${e.resolved ? '<span class="status-txt good">محلول</span>' : `<button class="btn xs" type="button" data-fix-err="${esc(e.id)}">تم الحل</button>`}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>` : '<p class="small muted" style="margin:0">لا توجد أعطال مسجّلة لهذه النسخة.</p>'}

      ${daily.length ? `<div class="stack" style="gap:6px">
        <strong class="small">ملخص آخر الأيام</strong>
        <div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>اليوم</th><th>فواتير</th><th>المبيعات</th><th>المنتجات</th><th>الأجهزة</th><th>أخطاء</th></tr></thead>
          <tbody>${daily.slice(0, 7).map((r) => `<tr>
            <td class="mono small">${esc(r.day)}</td>
            <td class="num small">${num(r.salesCount)}</td>
            <td class="num small">${num(r.salesTotal)}</td>
            <td class="num small">${num(r.productsCount)}</td>
            <td class="num small">${num(r.devicesOnline)}</td>
            <td class="num small">${r.errorsCount ? `<span class="status-txt bad">${num(r.errorsCount)}</span>` : '0'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>` : ''}

      <div class="row">
        <button class="btn sm danger" type="button" id="hqDelInstBtn">حذف السجل</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إغلاق</button>
      </div>
    </div>`, true);

    const runPatch = async (body, msg) => {
      try {
        await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}`, { method: 'PATCH', body });
        toast(msg);
        d.close();
        onChanged();
      } catch (err) { toast(err.message); }
    };

    $$('[data-act]', d).forEach((btn) => {
      btn.onclick = async () => {
        const act = btn.dataset.act;
        if (act === 'ext30') return runPatch({ extendDays: 30, status: 'active' }, 'تم تمديد الاشتراك 30 يوم');
        if (act === 'ext365') return runPatch({ extendDays: 365, status: 'active' }, 'تم تمديد الاشتراك سنة');
        if (act === 'readonly') return runPatch({ status: 'read_only', suspendReason: 'تم تحويل النسخة إلى وضع القراءة فقط لحين المراجعة.' }, 'تم التحويل إلى وضع القراءة فقط');
        if (act === 'activate') return runPatch({ status: 'active', suspendReason: '' }, 'تم تفعيل النسخة');
        if (act === 'kill') {
          const reasonBox = showDialog(`<form id="killForm" class="stack">
            <h3 style="margin:0">تأكيد إيقاف النسخة</h3>
            <label class="field">سبب الإيقاف (يظهر لصاحب المحل)<input name="reason" value="انتهاء الاشتراك أو مخالفة شروط الاستخدام" required></label>
            <div class="row"><button class="btn danger" type="submit">تأكيد الإيقاف</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
          </form>`);
          $('#killForm', reasonBox).onsubmit = async (ev) => {
            ev.preventDefault();
            const reason = ev.currentTarget.reason.value.trim();
            reasonBox.close();
            await runPatch({ status: 'killed', suspendReason: reason }, 'تم إيقاف النسخة وإرسال الأمر');
          };
          return;
        }
        if (act === 'rotate') {
          try {
            const out = await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}/token/rotate`, { method: 'POST', body: {} });
            showTokenModal(ctx, inst.businessName, inst.storeCode, out.token);
          } catch (err) { toast(err.message); }
        }
      };
    });

    $('#hqDirectMsg', d).onsubmit = async (e) => {
      e.preventDefault();
      const message = e.currentTarget.message.value.trim();
      if (!message) return;
      try {
        await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}/command`, {
          method: 'POST',
          body: { type: 'notice', payload: { title: 'رسالة من إدارة دكان', message, severity: 'info' } },
        });
        toast('تم جدولة الرسالة للنسخة');
        e.currentTarget.reset();
      } catch (err) { toast(err.message); }
    };

    $$('[data-fix-err]', d).forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/errors/${encodeURIComponent(b.dataset.fixErr)}/resolve`, { method: 'POST', body: {} });
          toast('تم إغلاق العطل');
          d.close();
          onChanged();
        } catch (err) { toast(err.message); }
      };
    });

    $('#hqDelInstBtn', d).onclick = async () => {
      const conf = showDialog(`<div class="stack">
        <h3 style="margin:0">حذف سجل «${esc(inst.businessName)}»؟</h3>
        <p class="small muted" style="margin:0">سيُحذف السجل والقياسات من لوحة القيادة فقط ولن تتأثر بيانات المحل المحلية.</p>
        <div class="row"><button class="btn danger" type="button" id="doDelInst">نعم، حذف</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </div>`);
      $('#doDelInst', conf).onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}`, { method: 'DELETE' });
          conf.close();
          d.close();
          toast('تم حذف السجل');
          onChanged();
        } catch (err) { toast(err.message); }
      };
    };
  }

  function openCreateTenantModal(ctx, onDone) {
    const { api, toast, showDialog } = ctx;
    const d = showDialog(`<form id="newTenantForm" class="stack">
      <h2 style="margin:0">إنشاء متجر سحابي جديد</h2>
      <label class="field">اسم المتجر<input name="businessName" required maxlength="80"></label>
      <label class="field">رابط المتجر (slug)<input name="slug" class="ltr" required maxlength="32" placeholder="my-shop"></label>
      <label class="field">البريد الإلكتروني للمالك<input name="email" type="email" class="ltr" required></label>
      <label class="field">كلمة سر المالك (8+ أحرف)<input name="password" type="password" required minlength="8"></label>
      <div class="grid2">
        <label class="field">الباقة<select name="plan">
          <option value="trial">تجريبية (14 يوم)</option>
          <option value="starter" selected>البداية الذكية (1,200 ج)</option>
          <option value="scale">النمو والسلاسل (4,500 ج)</option>
          <option value="enterprise">المؤسسات (15,000 ج)</option>
        </select></label>
        <label class="field">الدورة<select name="billingCycle">
          <option value="monthly">شهري</option>
          <option value="yearly">سنوي</option>
        </select></label>
      </div>
      <div class="err" id="ntErr"></div>
      <div class="row">
        <button class="btn primary" type="submit">إنشاء المتجر</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </form>`);
    $('#newTenantForm', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      $('#ntErr', d).textContent = '';
      try {
        await api('/api/saas/admin/tenants', {
          method: 'POST',
          body: {
            businessName: f.businessName.value,
            slug: f.slug.value,
            email: f.email.value,
            password: f.password.value,
            plan: f.plan.value,
            billingCycle: f.billingCycle.value,
          },
        });
        d.close();
        toast('تم إنشاء المتجر السحابي');
        onDone();
      } catch (err) { $('#ntErr', d).textContent = err.message; }
    };
  }

  function openProofModal(ctx, reqId) {
    ctx.showDialog(`<div class="stack">
      <h3 style="margin:0">إيصال التحويل</h3>
      <img src="/api/saas/admin/proofs/${encodeURIComponent(reqId)}" alt="إيصال التحويل" style="max-width:100%;max-height:70vh;object-fit:contain;border-radius:10px;border:1px solid var(--line)">
      <div class="row"><span class="spacer"></span><button class="btn" type="button" data-close>إغلاق</button></div>
    </div>`, true);
  }

  function openRejectModal(ctx, reqId, onDone) {
    const { api, toast, showDialog } = ctx;
    const d = showDialog(`<form id="admRejectForm" class="stack">
      <h3 style="margin:0">رفض طلب الترقية</h3>
      <label class="field">سبب الرفض (يظهر لصاحب المتجر)<textarea name="reason" rows="3" maxlength="300" placeholder="مثال: صورة التحويل غير واضحة أو المبلغ غير مطابق"></textarea></label>
      <div class="err" id="rejErr"></div>
      <div class="row"><button class="btn danger" type="submit">تأكيد الرفض</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    $('#admRejectForm', d).onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/api/saas/admin/upgrade-requests/${encodeURIComponent(reqId)}/resolve`, {
          method: 'POST',
          body: { action: 'reject', reason: e.currentTarget.reason.value.trim() },
        });
        d.close();
        toast('تم رفض الطلب');
        onDone();
      } catch (err) { $('#rejErr', d).textContent = err.message; }
    };
  }

  window.DK_SAAS_ADMIN_VIEWS = {
    showTokenModal,
    openCreateInstanceModal,
    openInstanceDetail,
    openCreateTenantModal,
    openProofModal,
    openRejectModal,
  };
})();
