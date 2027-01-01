# دليل استضافة دكان ERP على Hostinger VPS (جاهز للإطلاق التجاري)

> **ملاحظة مهمة جدًا:** هذا النظام يحتاج **Hostinger VPS (Ubuntu 22.04 أو 24.04)** وليس الاستضافة المشتركة العادية (Shared Hosting / PHP)، لأنه يعمل بـ **Node.js 22 + SQLite WAL + PostgreSQL 16 + Redis 7 + Caddy HTTPS**.

## 1) اختيار خطة Hostinger المناسبة
- **محل واحد أو فرعين:** خطة **KVM 1** (4GB RAM / 1 vCPU / NVMe) ممتازة جدًا.
- **عدة فروع أو تشغيل SaaS لأكثر من متجر:** خطة **KVM 2** (8GB RAM / 2 vCPU / NVMe) أو أعلى.
- نظام التشغيل أثناء الإعداد: **Ubuntu 24.04 LTS** (أو 22.04).

## 2) ربط الدومين (DNS)
من لوحة إدارة الدومين في Hostinger أضف سجل **A**:
- **Name / Host:** `pos` (أو `@` للدومين الرئيسي)
- **Points to / Value:** عنوان الـ IP العام الخاص بالـ VPS
- **TTL:** افتراضي (300–14400)

انتظر 5–15 دقيقة حتى ينتشر DNS قبل تشغيل التثبيت حتى يصدر Caddy شهادة SSL تلقائيًا.

## 3) تجهيز السيرفر وتأمين الجدار الناري (SSH)
اتصل بالسيرفر:
```bash
ssh root@YOUR_VPS_IP
```
ثم فعّل الجدار الناري (UFW) وافتح SSH وHTTP/HTTPS فقط:
```bash
apt update && apt upgrade -y
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
```

## 4) رفع المشروع وتشغيل التثبيت بأمر واحد
```bash
mkdir -p /opt/dukkan
cd /opt/dukkan
git clone https://github.com/mrbahaa989/Dukkan-erp-v2-1.git .
chmod +x deploy/install.sh deploy/backup-offsite.sh
sudo bash deploy/install.sh pos.yourdomain.com
```
يقوم `deploy/install.sh` تلقائيًا بكل التالي:
1. تثبيت Docker وDocker Compose إن لم يكونا مثبتين.
2. إنشاء `deploy/.env.vps` بصلاحيات `600` وتوليد كل الأسرار العشوائية الفريدة (`SETUP_TOKEN` و`DUKKAN_VAULT_KEY` و`LICENSE_INTEGRITY_SECRET` و`BACKUP_ENCRYPTION_KEY` و`PIN_LOOKUP_SECRET` و`SQL_PASSWORD` و`REDIS_PASSWORD`).
3. ضبط إعدادات الإنتاج (`TRUST_PROXY=true` و`ALLOW_IFRAME=0` و`DEMO_MODE=false` و`SQLITE_SYNCHRONOUS=FULL`).
4. بناء وتشغيل: **Dukkan ERP + PostgreSQL 16 + Redis 7 + Caddy HTTPS** على شبكة خاصة مع تدوير السجلات تلقائيًا لمنع امتلاء القرص.
5. انتظار الجاهزية (`/health/ready`) ثم طباعة **رابط إعداد المالك السري** (`https://pos.yourdomain.com/#setup=...`).

## 5) فحص الإطلاق المباشر بعد التشغيل
```bash
node scripts/post-deploy-smoke.mjs https://pos.yourdomain.com
```
افتح أيضًا في المتصفح:
- `https://pos.yourdomain.com/health/ready` ← يجب أن ترى `ok: true` و`postgres.ok: true`.
- `https://pos.yourdomain.com/#setup=...` ← لإنشاء حساب المالك وكلمة السر القوية (مرة واحدة فقط).

## 6) تفعيل النسخ الاحتياطي اليومي خارج السيرفر (مهم جدًا)
1. ثبّت `rclone` واربطه بـ Google Drive أو Cloudflare R2 أو Backblaze B2 أو S3:
   ```bash
   curl https://rclone.org/install.sh | bash
   rclone config
   ```
2. أضف اسم الوجهة وتنبيه الأعطال داخل `deploy/.env.vps`:
   ```env
   BACKUP_RCLONE_REMOTE=gdrive:dukkan-backups
   MONITOR_ALERT_WEBHOOK_URL=https://hooks.slack.com/...   # أو Discord / Webhook خاص
   ```
3. جدوِل النسخ الاحتياطي اليومي الساعة 3 صباحًا عبر `crontab -e`:
   ```cron
   0 3 * * * /opt/dukkan/deploy/backup-offsite.sh >> /var/log/dukkan-backup.log 2>&1
   ```
   السكربت يقرأ `deploy/.env.vps` تلقائيًا، ويأخذ نسخة مشفرة من SQLite **و**نسخة `pg_dump` من حاوية PostgreSQL، ويرفعهما إلى `rclone`، ويحتفظ بآخر 14 يومًا محليًا.

## 7) تفعيل التكاملات الخارجية (عند جاهزية المفاتيح)
افتح `deploy/.env.vps` وعدّل ما تحتاجه فقط، ثم نفّذ `docker compose -f deploy/docker-compose.yml --env-file deploy/.env.vps up -d`:
- **الدفع الإلكتروني (مصر):** `PAYMOB_SECRET_KEY`, `PAYMOB_PUBLIC_KEY`, `PAYMOB_INTEGRATION_IDS`, `PAYMOB_HMAC_SECRET`
- **الدفع الإلكتروني (الخليج):** `MOYASAR_*` أو `TAP_*`
- **الفاتورة الإلكترونية المصرية (ETA):** ابدأ على `ETA_ENVIRONMENT=preprod` ثم اختبر قبل التحويل لـ `production`.
- **الفاتورة السعودية (ZATCA):** ابدأ على `ZATCA_ENVIRONMENT=sandbox`.
- **واتساب الأعمال الرسمي:** `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_API_VERSION`
- **البريد الإلكتروني الرسمي:** `EMAIL_FROM` + `RESEND_API_KEY` أو `POSTMARK_SERVER_TOKEN`
- **المساعد الذكي (اختياري):** `GEMINI_API_KEY`

بعدها شغّل فحص التكاملات داخل الحاوية:
```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.vps exec dukkan npm run check:integrations
```

## 8) التحديث الآمن دون فقدان البيانات
```bash
cd /opt/dukkan
git pull
sudo bash deploy/install.sh
```
يحتفظ التحديث بكل من `deploy/.env.vps` ومجلدات البيانات الدائمة (`dukkan_data`, `dukkan_backups`, `dukkan_pgdata`, `dukkan_redis`, `caddy_data`).
