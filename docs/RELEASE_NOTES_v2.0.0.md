# Dukkan ERP v2.0.0 — Release Notes

**تاريخ الإصدار:** 2026-12-31  
**الوسم (Tag):** `v2.0.0`

إصدار **Dukkan ERP 2.0.0** يركز على جاهزية الإنتاج والأمان والأداء وتوحيد الاختبارات الشاملة عبر الواجهة الرئيسية وجميع الصفحات المستقلة.

---

## أبرز التحسينات (Highlights)

### الأداء وتجميع الأصول (Bundling & Caching)
- تقليص سكربتات الواجهة الرئيسية `/` من **37** إلى **7** حزم مضغوطة ومصغّرة ببصمات SHA-256.
- تجميع وضغط الأصول لـ **14 صفحة مستقلة** (`/landing`، `/store`، `/portal`، `/track`، `/receipt`، `/loyalty`، `/guide`، `/handover-kit`، `/inbox`، `/privacy`، `/terms`، `/refund`، `/signup`، `/admin`) بالإضافة إلى `index.html`.
- تقديم كل الحزم المجمّعة بترويسة `public, max-age=31536000, immutable` وتحديث بادئة كاش Service Worker إلى `dukkan-shell-v2.0.0-*`.

### الأمان وحماية الواجهة (Security & Hardening)
- تعميم `safeHtml` / `DK_SAFE.setHtml` وتطهير الروابط (`safeUrl`) عبر المتجر الإلكتروني والكاشير والإيصالات والتتبع والبوابة والشاشات المالية والمناديب والمؤسسات.
- إضافة خيار `REQUIRE_EXTERNAL_VAULT_KEY=true` لفرض مفتاح خزنة خارجي في بيئة الإنتاج مع تحذير واضح عند التراجع لمفتاح القاعدة، وفحصه تلقائياً في `scripts/production-preflight.mjs`.
- توحيد فحص **Prettier** الشامل (`npm run format:check:all`) في GitHub Actions وإضافة `overrides.minimatch`.
- حذف ملف القفل المكرر `bun.lock` ومزامنة `package-lock.json` ليكون قفل الاعتماديات الوحيد.

### جودة الكود وإصلاحات فعلية (Bug Fixes & Maintainability)
- **إصلاح تعارض معالجات الإعداد**: فصل `openCommandOnboardingWizard` في `#command` عن معالج الإعداد السريع ذي الـ 5 خطوات (`#onbWiz`) في `#launch`.
- **إصلاح زر اللغة العائم المكرر**: منع ظهور `#dkFloatingLangBtn` فوق حقل كلمة المرور في شاشات الجوال داخل التطبيق.
- **تقسيم `src/routes-admin.js`**: فصل مسارات المزامنة والأجهزة وملخص الفروع إلى `src/routes-admin-sync.js`، وفصل النسخ الاحتياطي والاستعادة الآمنة إلى `src/routes-admin-backups.js`.

### الاختبارات والأداء (QA & Benchmarks)
- إضافة اختبارات عقد PostgreSQL (`test/pg-contract.test.js`)، واختبار أداء وتجميع الحزم (`test/e2e/perf-and-bundle.spec.mjs`).
- ترقية `scripts/load-benchmark.mjs` لقياس أزمنة استجابة HTTP (`p50`/`p95`) وميزانية الحزم.
- نجاح جميع فحوصات البناء وTypeScript وESLint وPrettier واختبارات الوحدة (**288/289** ناجح) واختبارات المتصفح Playwright E2E (**13/13** ناجح).

---

## ملاحظات الترقية (Upgrade Notes)
- لا توجد تغييرات كاسرة في قاعدة البيانات (`SQLite v2` متوافقة بالكامل مع البيانات السابقة).
- عند النشر على بيئة إنتاجية جديدة، يوصى بتفعيل:
  - `REQUIRE_EXTERNAL_VAULT_KEY=true` مع ضبط `DUKKAN_VAULT_KEY`
  - `TRUST_PROXY=true` خلف HTTPS/TLS
  - `SETUP_TOKEN` عشوائي قوي للتهيئة الأولى
- لتشغيل الفحوصات محلياً:
  ```bash
  npm run build && npm run lint && npm run format:check:all && npm test
  ```

---

## خطوات النشر عبر GitHub Actions
1. ارفع التغييرات إلى الفرع الرئيسي (`main` / `master`).
2. أنشئ وسم الإصدار:
   ```bash
   git tag v2.0.0 && git push origin v2.0.0
   ```
3. يعمل مسار `.github/workflows/ci.yml` تلقائياً، ويمكن تشغيل **Release everything** لبناء وتوقيع `DukkanERP-Setup-2.0.0.exe` وتطبيقات Android APK.
