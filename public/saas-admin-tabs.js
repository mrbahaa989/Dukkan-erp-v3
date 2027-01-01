/* Dukkan HQ — Tab view renderers extracted from public/saas-admin.js for modularity. */
(() => {
  'use strict';

  const OWNER_MANUAL_SECTIONS = [
    {
      title: '1. فهم البرنامج بالكامل (خريطة النظام من الألف إلى الياء)',
      body: 'دكان ERP مبني على Node.js 22 وSQLite WAL مع واجهة PWA تعمل أوفلاين وخطوط عربية محلية. أهم الشاشات: #pos (الكاشير والميزان والدفع المختلط)، #command (مركز القرار التنفيذي: المدير المالي، موازنة الفروع، استرجاع العملاء، حزمة المحاسب وقفل الشهر، رادار مكافحة التلاعب، فحص دقة النظام بالقرش)، #eta (الضرائب المصرية v1.0 & v1.2)، #accounting (القيد المزدوج)، #warehouses (الفروع والتحويلات)، #reps (المناديب وAPK)، /portal (بوابة العملاء والموردين)، /store (المتجر العام)، /admin (بوابة المالك HQ ومصنع التراخيص).',
    },
    {
      title: '2. متطلبات التسطيب والأجهزة ومتغيرات البيئة الدقيقة',
      body: 'الأجهزة: كمبيوتر Windows 10/11 (رام 4GB+، 10GB مساحة)، متصفح Chrome/Edge، قارئ باركود USB/HID، طابعة حرارية 80mm أو 58mm، ميزان باركود EAN-13، ودرج نقدية. أهم المتغيرات في .env: DUKKAN_VAULT_KEY (تشفير AES-256-GCM لأسرار الضرائب)، SAAS_ADMIN_KEY (دخول /admin)، HQ_SERVER_URL وHQ_INSTANCE_TOKEN وHQ_PUBLIC_KEY_PEM (ربط نسخ العملاء ببوابة HQ)، TRUST_PROXY=true (خلف HTTPS/Cloudflare)، BACKUP_RCLONE_REMOTE (النسخ السحابي التلقائي).',
    },
    {
      title: '3. إزاي تسطّبه للمحلات (4 أوضاع عملية خطوة بخطوة)',
      body: '(1) محل واحد ويندوز: شغّل INSTALL-ONE-CLICK.bat أو Windows EXE وفعّل التشغيل التلقائي عبر ENABLE-AUTOSTART.bat. (2) شبكة محل داخلية (LAN): الجهاز الرئيسي يفتح الخادم، وباقي الكاشيرات والتابلت تفتح عنوان IP المحلي بدون إنترنت. (3) موبايل صاحب المحل + مناديب: ثبّت dukkan-server.apk على موبايل المالك، وNetBird على نفس الشبكة، وdukkan-rep.apk للمندوب (راجع START-HERE.md). (4) سحابي لسلاسل الفروع: أنشئ نسخة العميل من /admin، سلّمه HQ_INSTANCE_TOKEN وHQ_SERVER_URL ومفتاح ترخيص Ed25519 مربوط بـ storeCode، وجرّب أول فاتورة ومرتجع ونسخة احتياطية مشفّرة قبل التسليم.',
    },
    {
      title: '4. إصدار مفاتيح التراخيص (Ed25519) والتحكم عن بُعد',
      body: 'المفتاح العام فقط داخل src/license.js، والمفتاح الخاص تملكه أنت وحدك أوفلاين. توليد زوج مفاتيح مرة واحدة: node scripts/license-keygen.mjs keypair --out ./owner-secrets. إصدار مفتاح مربوط بكود متجر العميل: node scripts/license-keygen.mjs sign --key ./owner-secrets/dukkan-license-private.pem --shop "اسم المحل" --store-code "STR-XXXXXX" --plan enterprise --days 365. لإيقاف عميل عن بُعد فورًا: من تبويب «النسخ المباعة» اضغط Suspend أو Read-only. لإلغاء مفتاح أوفلاين: Revoke من سجل التراخيص.',
    },
    {
      title: '5. تفعيل الضرائب المصرية (ETA v1.0 & v1.2)',
      body: 'اطلب من صاحب المحل التسجيل في بوابة مصلحة الضرائب والحصول على Client ID / Client Secret أو POS Serial / Pre-shared Key. أدخلها من داخل دكان (#eta ← إعداد الربط)، اختر Pre-Prod أولًا للتجربة واضغط «اختبار الاتصال»، ثم فعّل الإنتاج والإرسال التلقائي في الخلفية كل 60 ثانية. للقبول الحي في الإنتاج يلزم شهادة ختم إلكتروني (USB Token PKCS#11 أو Cloud HSM). كل الأسرار مشفّرة بـ AES-256-GCM.',
    },
    {
      title: '6. دليل البيع والإقناع والرد على الاعتراضات (Sales Playbook)',
      body: 'استهدف محلات ومجموعات مبيعاتها اليومية فوق 30 ألف جنيه أو لديها فرعين فأكثر. اعرض النظام في 5 دقائق من زاوية «حماية الأرباح» لا الكاشير: افتح المدير المالي، رادار مكافحة التلاعب، وقفل الشهر للمحاسب، واستخدم حاسبة ROI في /landing لإثبات أن النظام يسترد ثمنه في أيام. الردود السريعة: «السعر غالي» ← بيمنع خصومات وهدر ومرتجعات بأضعاف الاشتراك. «النت بيقطع» ← يشتغل أوفلاين 100%. «خايف على بياناتي» ← تشفير AES-256-GCM وسلسلة تدقيق SHA-256 ونسخ احتياطي مشفر. السلم الرسمي: البداية الذكية 750 ج/شهر (7,500/سنة) · النمو والسلاسل 2,900 ج/شهر (29,000/سنة) · المؤسسات 7,900 ج/شهر (79,000/سنة).',
    },
    {
      title: '7. قائمة التحقق السريعة قبل تسليم العميل ومتابعة ما بعد البيع',
      body: 'افتح #command ← «فحص الدقة والصحة» وتأكد من نتيجة 100% (تطابق الفواتير بالقرش + توازن القيود + تفرد SKU + سلامة SHA-256). اختبر باركود الميزان، الطابعة، أول فاتورة ومرتجع، ثم أصدِر نسخة احتياطية مشفّرة. راجع كل عميل كبير مرة شهريًا عبر تقرير المدير المالي وحزمة المحاسب لتضمن التجديد السنوي المستمر. المرجع الكامل للطباعة موجود في docs/OWNER_MANUAL_AR.md وGUIDE-AR.md وvendor/README.md.',
    },
  ];

  window.DK_SAAS_ADMIN_TABS = {
    OWNER_MANUAL_SECTIONS,

    renderRequestsTab(ctx) {
      const { cachedSaas, esc, num, PLAN_LABELS, METHOD_LABELS } = ctx;
      const reqs = (cachedSaas?.upgradeRequests || []).filter((r) => r.status === 'pending');
      return `<section class="card stack" style="gap:12px">
        <h2 style="margin:0">طلبات الترقية والتحويلات (${num(reqs.length)})</h2>
        ${reqs.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>المتجر</th><th>الترقية</th><th>الطريقة</th><th>المرجع والإيصال</th><th>ملاحظة</th><th>إجراء</th></tr></thead>
          <tbody>${reqs.map((r) => `<tr>
            <td><b>${esc(r.businessName)}</b><br><span class="mono xs muted">${esc(r.tenantSlug)}</span></td>
            <td class="small">${esc(PLAN_LABELS[r.fromPlan] || r.fromPlan)} ← <b>${esc(PLAN_LABELS[r.requestedPlan] || r.requestedPlan)}</b><br><span class="muted">${r.billingCycle === 'yearly' ? 'سنوي' : 'شهري'}</span></td>
            <td class="small">${esc(METHOD_LABELS[r.method] || r.method)}</td>
            <td class="small">${r.reference ? `<span class="mono">${esc(r.reference)}</span>` : '—'}${r.hasProof ? `<br><button class="btn xs" type="button" data-proof-id="${esc(r.id)}" style="margin-top:4px">عرض الإيصال</button>` : ''}</td>
            <td class="small muted">${esc(r.note || '—')}</td>
            <td><div class="row nowrap" style="gap:6px">
              <button class="btn xs primary" type="button" data-res-approve="${esc(r.id)}">قبول</button>
              <button class="btn xs danger" type="button" data-res-reject="${esc(r.id)}">رفض</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty"><b>لا توجد طلبات معلّقة حاليًا</b></div>'}
      </section>`;
    },

    renderErrorsTab(ctx) {
      const { cachedHq, esc, num, relTime } = ctx;
      const errs = cachedHq?.errors || [];
      return `<section class="card stack" style="gap:12px">
        <h2 style="margin:0">الأعطال المفتوحة في نسخ العملاء (${num(errs.length)})</h2>
        ${errs.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>المحل</th><th>الخطأ</th><th>المسار</th><th>مرات الحدوث</th><th>آخر ظهور</th><th></th></tr></thead>
          <tbody>${errs.map((e) => `<tr>
            <td><b>${esc(e.businessName)}</b><br><span class="mono xs muted">${esc(e.storeCode)}</span></td>
            <td class="small">${esc(e.message)}</td>
            <td class="mono xs muted">${esc(e.route || '—')}</td>
            <td class="num small">${num(e.count)}</td>
            <td class="small muted">${esc(relTime(e.lastSeenAt))}</td>
            <td><button class="btn xs primary" type="button" data-fix-err="${esc(e.id)}">تم الحل</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty"><b>ممتاز — لا توجد أعطال مفتوحة</b></div>'}
      </section>`;
    },

    renderBroadcastsTab(ctx) {
      const { cachedHq, esc, num, relTime, PLAN_LABELS } = ctx;
      const list = cachedHq?.broadcasts || [];
      return `<div class="grid2" style="gap:16px;align-items:start">
        <form class="card stack" id="hqBroadcastForm" style="gap:10px">
          <h2 style="margin:0">إرسال رسالة جماعية لكل النسخ</h2>
          <label class="field">العنوان<input name="title" required maxlength="120" placeholder="تحديث جديد متاح"></label>
          <label class="field">نص الرسالة<textarea name="message" required rows="3" maxlength="800"></textarea></label>
          <div class="grid2">
            <label class="field">الأهمية<select name="severity"><option value="info">معلومة</option><option value="warning">تنبيه</option><option value="critical">هام جدًا</option></select></label>
            <label class="field">الفئة المستهدفة<select name="targetPlan"><option value="all">كل الباقات</option><option value="trial">تجريبية</option><option value="starter">البداية الذكية (750 ج)</option><option value="scale">النمو والسلاسل (2,900 ج)</option><option value="enterprise">المؤسسات (7,900 ج)</option></select></label>
          </div>
          <button class="btn primary sm" type="submit">نشر الرسالة</button>
        </form>

        <section class="card stack" style="gap:10px">
          <h2 style="margin:0">الرسائل المنشورة (${num(list.length)})</h2>
          ${list.length ? `<div class="stack" style="gap:8px">${list.map((b) => `<div class="row" style="align-items:flex-start;justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:8px;gap:10px">
            <div>
              <b class="status-txt ${b.severity === 'critical' ? 'bad' : b.severity === 'warning' ? 'warn' : 'good'}">${esc(b.title)}</b>
              <div class="small muted">${esc(b.message)}</div>
              <div class="xs muted">${esc(b.targetPlan === 'all' ? 'الكل' : (PLAN_LABELS[b.targetPlan] || b.targetPlan))} · ${esc(relTime(b.createdAt))}</div>
            </div>
            <button class="btn xs danger" type="button" data-del-bc="${esc(b.id)}">حذف</button>
          </div>`).join('')}</div>` : '<p class="small muted" style="margin:0">لا توجد رسائل جماعية بعد.</p>'}
        </section>
      </div>`;
    },

    renderSettingsTab(ctx) {
      const { cachedSaas, esc, num, money } = ctx;
      const ps = cachedSaas?.paymentSettings || {};
      const payments = cachedSaas?.payments || [];
      const integrations = cachedSaas?.integrations?.items || [];
      const readyCount = cachedSaas?.integrations?.readyCount ?? 0;
      const totalCount = cachedSaas?.integrations?.totalCount ?? integrations.length;
      const statusBadge = (st) => {
        if (st === 'ready') return '<span class="status-txt good">جاهز</span>';
        if (st === 'offline') return '<span class="status-txt good">آمن (أوفلاين)</span>';
        if (st === 'partial') return '<span class="status-txt warn">ناقص جزئيًا</span>';
        return '<span class="status-txt warn">بانتظار المفاتيح</span>';
      };
      return `<div class="stack" style="gap:16px">
        <div class="grid2" style="gap:16px;align-items:start">
          <form class="card stack" id="admPaySettingsForm" style="gap:10px">
            <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap">
              <h2 style="margin:0">إعدادات التحصيل اليدوي</h2>
              <span class="spacer"></span>
              <span class="xs muted">Paymob: <b>${cachedSaas?.paymobConfigured ? 'مفعّل' : 'غير مهيّأ'}</b></span>
            </div>
            <label class="field">عنوان إنستاباي<input name="instapayHandle" class="ltr" value="${esc(ps.instapayHandle || '')}" placeholder="example@instapay"></label>
            <label class="field">رقم فودافون كاش / المحفظة<input name="vodafoneCashNumber" class="ltr" value="${esc(ps.vodafoneCashNumber || '')}"></label>
            <label class="field">بيانات الحساب البنكي<textarea name="bankAccountText" rows="2">${esc(ps.bankAccountText || '')}</textarea></label>
            <label class="field">تعليمات التحويل<textarea name="instructions" rows="2">${esc(ps.instructions || '')}</textarea></label>
            <button class="btn primary sm" type="submit">حفظ</button>
          </form>
          <section class="card stack" style="gap:10px">
            <h2 style="margin:0">سجل دفعات Paymob (${num(payments.length)})</h2>
            ${payments.length ? `<div class="table-wrap"><table>
              <thead><tr><th>المتجر</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th></tr></thead>
              <tbody>${payments.slice(0, 15).map((pay) => `<tr>
                <td class="mono small">${esc(pay.tenantSlug)}</td>
                <td class="num small">${money((pay.amountCents || 0) / 100)}</td>
                <td><span class="status-txt ${pay.status === 'paid' ? 'good' : pay.status === 'failed' ? 'bad' : 'warn'}">${pay.status === 'paid' ? 'مدفوع' : pay.status === 'failed' ? 'فشل' : 'معلّق'}</span></td>
                <td class="small muted num">${esc(String(pay.paidAt || pay.createdAt || '').slice(0, 10))}</td>
              </tr>`).join('')}</tbody>
            </table></div>` : '<p class="small muted" style="margin:0">لا توجد عمليات دفع إلكتروني بعد.</p>'}
          </section>
        </div>

        <section class="card stack" style="gap:12px">
          <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap">
            <h2 style="margin:0">جاهزية التكاملات الخارجية</h2>
            <span class="spacer"></span>
            <span class="xs muted num">${num(readyCount)} / ${num(totalCount)} جاهز (بدون كشف أي أسرار)</span>
          </div>
          ${integrations.length ? `<div class="table-wrap"><table>
            <thead><tr><th>التكامل</th><th>الوضع</th><th>الحالة</th><th>المتغيرات المطلوبة</th><th>الإجراء التالي</th></tr></thead>
            <tbody>${integrations.map((it) => `<tr>
              <td><b>${esc(it.label)}</b></td>
              <td class="mono xs muted">${esc(it.mode)}</td>
              <td>${statusBadge(it.status)}</td>
              <td class="mono xs muted">${it.missing?.length ? esc(it.missing.join('، ')) : 'مكتمل'}</td>
              <td class="small">${esc(it.note)}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted" style="margin:0">شغّل npm run check:integrations على الخادم لفحص كل التكاملات.</p>'}
        </section>

        <section class="card stack" style="gap:10px">
          <h2 style="margin:0">حزمة النسخ والتسليم للمحلات</h2>
          <div class="table-wrap"><table>
            <thead><tr><th>النسخة</th><th>الاستخدام الأنسب</th><th>مصدر التجهيز</th></tr></thead>
            <tbody>
              <tr><td><b>الويب وPWA</b></td><td class="small">تشغيل فوري على الكمبيوتر والتابلت والموبايل بدون إنترنت</td><td class="mono xs muted">/ (جاهز الآن)</td></tr>
              <tr><td><b>Windows EXE</b></td><td class="small">تثبيت مباشر بضغطة واحدة داخل المحل مع خادم محلي</td><td class="mono xs muted">desktop/ · build-windows-exe.yml</td></tr>
              <tr><td><b>تطبيق المندوبات APK</b></td><td class="small">بيع ميداني وطباعة بلوتوث ومزامنة مع المحل</td><td class="mono xs muted">mobile/rep-app/ · build-rep-apk.yml</td></tr>
              <tr><td><b>خادم أندرويد APK</b></td><td class="small">تشغيل دكان بالكامل على هاتف المالك بدون كمبيوتر</td><td class="mono xs muted">mobile/server-app/ · release.yml</td></tr>
              <tr><td><b>دليل التسليم الموحد</b></td><td class="small">قائمة فحص الأجهزة والنسخ الاحتياطي وتفعيل المفاتيح</td><td class="mono xs muted">docs/DELIVERY_CHECKLIST_AR.md</td></tr>
            </tbody>
          </table></div>
        </section>
      </div>`;
    },

    renderLicensesTab(ctx) {
      const { cachedLicenses, lastIssuedKey, esc, num, PLAN_LABELS } = ctx;
      const list = cachedLicenses.licenses || [];
      const srvSign = Boolean(cachedLicenses.serverSigningEnabled);
      return `<div class="stack" style="gap:16px">
        <div class="notice ${srvSign ? 'good' : 'warn'} small">
          <b>وضع التوقيع الحالي:</b> ${srvSign ? 'التوقيع الفوري مفعّل عبر مفتاح الخادم (LICENSE_PRIVATE_KEY_PEM).' : 'الوضع الآمن (توقيع أوفلاين): لا يوجد مفتاح خاص على السيرفر. عند الإنشاء نسجّل الطلب ونعطيك أمر CLI جاهزًا للتوقيع على جهازك.'}
        </div>
        <div class="grid2" style="gap:16px;align-items:start">
          <form class="card stack" id="hqLicenseForm" style="gap:10px">
            <h2 style="margin:0">إصدار مفتاح ترخيص جديد</h2>
            <label class="field">اسم المحل / العميل<input name="shopName" required maxlength="120" placeholder="سوبر ماركت النور"></label>
            <div class="grid2">
              <label class="field">كود المتجر (storeCode)<input name="storeCode" class="ltr mono" maxlength="40" placeholder="STR-A1B2C3"></label>
              <label class="field">الباقة<select name="plan">
                <option value="starter">البداية الذكية (750 ج)</option>
                <option value="scale">النمو والسلاسل (2,900 ج)</option>
                <option value="enterprise" selected>المؤسسات (7,900 ج)</option>
              </select></label>
            </div>
            <div class="grid3">
              <label class="field">المدة (أيام)<input name="days" type="number" min="1" max="3650" value="365"></label>
              <label class="field">حد الفروع<input name="maxBranches" type="number" min="0" placeholder="بلا حد"></label>
              <label class="field">حد الموظفين<input name="maxUsers" type="number" min="0" placeholder="بلا حد"></label>
            </div>
            <label class="field">ملاحظة<input name="note" maxlength="200" placeholder="رقم الفاتورة أو العقد"></label>
            <button class="btn primary sm" type="submit">${srvSign ? 'إصدار وتوقيع المفتاح الآن' : 'تسجيل الترخيص وتجهيز أمر التوقيع'}</button>
          </form>

          <section class="card stack" style="gap:10px">
            <h2 style="margin:0">نتيجة الإصدار الأخير</h2>
            ${lastIssuedKey ? `<div class="stack" style="gap:8px">
              <div class="small"><b>المعرف:</b> <span class="mono">${esc(lastIssuedKey.license.id)}</span> · <b>العميل:</b> ${esc(lastIssuedKey.license.shopName)}</div>
              ${lastIssuedKey.licenseKey ? `<label class="field">مفتاح الترخيص الموقّع<textarea class="ltr mono xs" rows="4" readonly>${esc(lastIssuedKey.licenseKey)}</textarea></label>
                <button class="btn primary sm" type="button" id="copyIssuedKeyBtn">نسخ مفتاح الترخيص</button>` : ''}
              <label class="field">أمر التوقيع الأوفلاين (CLI)<textarea class="ltr mono xs" rows="3" readonly>${esc(lastIssuedKey.cliCommand)}</textarea></label>
              <button class="btn sm" type="button" id="copyCliBtn">نسخ أمر التوقيع</button>
            </div>` : '<p class="small muted" style="margin:0">أكمل النموذج المقابل لإصدار مفتاح ترخيص أو تجهيز أمر التوقيع الأوفلاين.</p>'}
          </section>
        </div>

        <section class="card stack" style="gap:10px">
          <h2 style="margin:0">سجل التراخيص المُصدرة (${num(list.length)})</h2>
          ${list.length ? `<div class="table-wrap"><table style="min-width:0">
            <thead><tr><th>المعرف</th><th>المحل</th><th>كود المتجر</th><th>الباقة</th><th>ينتهي في</th><th>الحالة</th><th></th></tr></thead>
            <tbody>${list.map((l) => `<tr>
              <td class="mono xs"><b>${esc(l.id)}</b></td>
              <td>${esc(l.shopName)}</td>
              <td class="mono xs muted">${esc(l.storeCode || 'غير مربوط')}</td>
              <td class="small">${esc(PLAN_LABELS[l.plan] || l.plan)}</td>
              <td class="small muted num">${esc(String(l.expiresAt || '').slice(0, 10))}</td>
              <td class="small">${l.status === 'revoked' ? '<span class="status-txt bad">ملغى</span>' : l.status === 'issued' ? '<span class="status-txt good">موقّع</span>' : '<span class="status-txt warn">بانتظار توقيع أوفلاين</span>'}</td>
              <td class="num">${l.status !== 'revoked' ? `<button class="btn xs danger" type="button" data-rev-lic="${esc(l.id)}">إلغاء</button>` : ''}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted" style="margin:0">لا توجد تراخيص مسجلة بعد.</p>'}
        </section>
      </div>`;
    },

    renderManualTab(ctx) {
      const { manualQuery, esc } = ctx;
      const q = manualQuery.trim().toLowerCase();
      const sections = OWNER_MANUAL_SECTIONS.filter((s) => !q || s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q));
      return `<section class="card stack" style="gap:12px">
        <div class="row wrap" style="justify-content:space-between;align-items:center;gap:10px">
          <div>
            <h2 style="margin:0">دليل مالك مشروع دكان (من 1 إلى ي)</h2>
            <p class="small muted" style="margin:2px 0 0">المرجع الكامل لتشغيل المشروع، إصدار المفاتيح، ربط الضرائب المصرية، وإدارة العملاء. الملف الكامل: <span class="mono">docs/OWNER_MANUAL_AR.md</span></p>
          </div>
          <input type="search" id="hqManualSearch" value="${esc(manualQuery)}" placeholder="ابحث داخل الدليل..." style="min-width:220px">
        </div>
        <div class="stack" style="gap:10px">
          ${sections.map((s) => `<article style="padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg)">
            <h3 style="margin:0 0 6px;font-size:15px">${esc(s.title)}</h3>
            <p class="small" style="margin:0;line-height:1.8">${esc(s.body)}</p>
          </article>`).join('') || '<p class="small muted">لا توجد نتائج مطابقة لبحثك.</p>'}
        </div>
      </section>`;
    },
  };
})();
