// Owner / Manager REST routes for Field Sales Reps (Van Sales) under /api/reps/*.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getLanAddresses, getRequestPort, isLoopbackHost } from './lan.js';
import { send, readJson } from './http.js';
import { hashPasswordAsync } from './auth.js';
import { ROLES } from './permissions.js';
import { round2 as r2 } from './money.js';
import { resolveShopTimeZone, todayIn } from './day.js';
import {
  updateRepSettings,
  createRepProfile,
  updateRepProfile,
  approveRepStockRequest,
  rejectRepStockRequest,
  approveRepTransferRequest,
  rejectRepTransferRequest,
  listRepCustomers,
  setRepRoute,
  assignCustomerToRep,
  approveRepReturn,
  rejectRepReturn,
  getRepInventorySummary,
  previewRepSettlement,
  closeRepSettlement,
  approveRepCreditRequest,
  rejectRepCreditRequest,
  getOwnerRepsDashboard,
  NO_SALE_REASONS,
  EXPENSE_KINDS,
} from './field-reps.js';
import {
  createRepPairingCode,
  revokeRepDevice,
  getActiveRepShift,
  computeRepRiskReport,
  getRepAppRelease,
} from './rep-security.js';

export function createRepsOwnerHandler({
  data,
  clean,
  normDigits,
  save,
  books,
  env = process.env,
  revokeUserSessions = null,
}) {
  return async function handleRepsOwner(req, res, url, p, method, who) {
    if (!p.startsWith('/api/reps')) return false;
    if (who !== 'owner') {
      return send(res, 403, { error: 'هذا الإجراء متاح للمالك أو مدير المناديب فقط' });
    }

    if (p === '/api/reps/dashboard' && method === 'GET') {
      return send(res, 200, {
        ...getOwnerRepsDashboard(data),
        noSaleReasons: NO_SALE_REASONS,
        expenseKinds: EXPENSE_KINDS,
        warehouses: (data.warehouses || []).filter(
          (w) => w.active !== false && w.type !== 'van' && w.type !== 'van_damaged'
        ),
        customers: (data.parties || [])
          .filter((c) => c.type === 'customer' && c.active !== false)
          .map((c) => ({
            id: c.id,
            name: c.name,
            phone: c.phone || '',
            balance: r2(c.balance || 0),
            creditLimit: r2(c.creditLimit || 0),
            assignedRepId: c.assignedRepId || null,
          })),
      });
    }

    if (p === '/api/reps/settings' && method === 'GET') {
      return send(res, 200, { settings: data.repSettings });
    }
    if (p === '/api/reps/settings' && method === 'PUT') {
      const b = await readJson(req);
      const settings = updateRepSettings(data, b, req.actor || 'owner');
      save();
      return send(res, 200, { settings });
    }

    if (p === '/api/reps' && method === 'GET') {
      return send(res, 200, { reps: data.repProfiles });
    }
    if (p === '/api/reps' && method === 'POST') {
      const b = await readJson(req);
      let userId = clean(b.userId || '', 80) || null;
      let userName = clean(b.userName || b.name || '', 60);
      // Optional inline account creation with PIN for mobile login
      if (!userId && b.pin) {
        const pin = String(normDigits(b.pin)).trim();
        if (!/^\d{6,8}$/.test(pin)) return send(res, 400, { error: 'الرقم السري للمندوب يجب أن يكون 6 إلى 8 أرقام' });
        const loginName = clean(b.userName || b.name || '', 40);
        if (!loginName) return send(res, 400, { error: 'اسم الدخول للمندوب مطلوب' });
        if ((data.users || []).some((u) => u.name.trim().toLowerCase() === loginName.toLowerCase())) {
          return send(res, 409, { error: 'يوجد موظف آخر بنفس اسم الدخول' });
        }
        const newUser = {
          id: crypto.randomUUID(),
          name: loginName,
          role: 'sales_rep',
          perms: [...ROLES.sales_rep.perms],
          pin: await hashPasswordAsync(pin),
          active: true,
          createdAt: new Date().toISOString(),
        };
        data.users ||= [];
        data.users.push(newUser);
        userId = newUser.id;
        userName = newUser.name;
      }
      const rep = createRepProfile(
        data,
        {
          ...b,
          userId,
          userName,
          commissionRate: b.commissionRate !== undefined ? normDigits(b.commissionRate) : undefined,
          maxDiscountPercent: b.maxDiscountPercent !== undefined ? normDigits(b.maxDiscountPercent) : undefined,
          dailyTarget: b.dailyTarget !== undefined ? normDigits(b.dailyTarget) : undefined,
        },
        req.actor || 'owner'
      );
      save();
      return send(res, 201, { rep });
    }

    let m;
    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)$/)) && method === 'PUT') {
      const b = await readJson(req);
      const rep = updateRepProfile(
        data,
        m[1],
        {
          ...b,
          commissionRate: b.commissionRate !== undefined ? normDigits(b.commissionRate) : undefined,
          maxDiscountPercent: b.maxDiscountPercent !== undefined ? normDigits(b.maxDiscountPercent) : undefined,
          dailyTarget: b.dailyTarget !== undefined ? normDigits(b.dailyTarget) : undefined,
        },
        req.actor || 'owner'
      );
      save();
      return send(res, 200, { rep });
    }

    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/inventory$/)) && method === 'GET') {
      return send(res, 200, getRepInventorySummary(data, m[1]));
    }

    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/route$/)) && method === 'GET') {
      return send(res, 200, {
        stops: listRepCustomers(data, m[1]),
        visits: (data.repVisits || []).filter((v) => v.repId === m[1]).slice(0, 60),
      });
    }
    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/route$/)) && method === 'PUT') {
      const b = await readJson(req);
      const route = setRepRoute(data, {
        repId: m[1],
        stops: Array.isArray(b.stops) ? b.stops : [],
        actor: req.actor || 'owner',
      });
      save();
      return send(res, 200, { route });
    }
    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/customers$/)) && method === 'POST') {
      const b = await readJson(req);
      const party = assignCustomerToRep(data, {
        repId: m[1],
        partyId: b.partyId,
        assigned: b.assigned !== false,
        actor: req.actor || 'owner',
      });
      save();
      return send(res, 200, { party });
    }

    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/pair$/)) && method === 'POST') {
      const b = await readJson(req);
      const proto = String(req.headers['x-forwarded-proto'] || 'http')
        .split(',')[0]
        .trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim();
      // A permanent internet address wins: reps outside the shop cannot reach a LAN or localhost one.
      const rawPubUrl = String(env.PUBLIC_URL || '');
      const publicUrl = /^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(rawPubUrl) ? rawPubUrl.replace(/\/$/, '') : '';
      let baseUrl = publicUrl || b.baseUrl || (host ? `${proto}://${host}` : '');
      // The owner may browse on the server itself (127.0.0.1): phones need the network address.
      try {
        if (baseUrl && isLoopbackHost(new URL(baseUrl).host)) {
          const lan = getLanAddresses(getRequestPort(req)).find((a) => a.isPrivate);
          baseUrl = lan ? lan.url : '';
        }
      } catch {
        baseUrl = ''; /* interfaces unavailable: the rep app finds the server itself */
      }
      const out = createRepPairingCode(data, {
        repId: m[1],
        label: b.label,
        createdBy: req.actor || 'owner',
        baseUrl,
      });
      save();
      const repApkFile = String(env.REP_APK_FILE || '');
      const hasApk = Boolean(repApkFile) && fs.existsSync(repApkFile);
      const appUrl =
        hasApk && publicUrl ? `${publicUrl}/downloads/dukkan-rep.apk` : getRepAppRelease(env).downloadUrl || '';
      return send(res, 200, { ...out, publicUrl, appUrl });
    }
    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/device\/revoke$/)) && method === 'POST') {
      const out = revokeRepDevice(data, m[1], req.actor || 'owner', revokeUserSessions);
      save();
      return send(res, 200, out);
    }

    if (p === '/api/reps/map/live' && method === 'GET') {
      const reps = data.repProfiles
        .filter((r) => r.active !== false)
        .map((r) => {
          const shift = getActiveRepShift(data, r.id);
          return {
            id: r.id,
            code: r.code,
            name: r.name,
            phone: r.phone || '',
            vehicle: r.vehicle || '',
            activeShift: shift ? { id: shift.id, startedAt: shift.startedAt } : null,
            lastLocation: r.lastLocation || null,
            mockLocationLocked: Boolean(r.mockLocationLocked),
            hasActiveSos: (data.repSosEvents || []).some((e) => e.repId === r.id && !e.resolved),
          };
        });
      return send(res, 200, { reps, sosActive: (data.repSosEvents || []).filter((e) => !e.resolved).slice(0, 20) });
    }
    if (p === '/api/reps/map/day' && method === 'GET') {
      const repId = clean(url.searchParams.get('repId') || '', 80);
      const date = clean(url.searchParams.get('date') || todayIn(resolveShopTimeZone(data)), 10);
      const track = (data.repLocations || [])
        .filter((l) => (!repId || l.repId === repId) && l.date === date && !l.isMock)
        .slice(0, 2000)
        .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
      const sales = (data.sales || [])
        .filter(
          (s) =>
            s.channel === 'field_rep' &&
            !s.refunded &&
            (!repId || s.repId === repId) &&
            String(s.at || '').slice(0, 10) === date
        )
        .map((s) => ({
          id: s.id,
          no: s.no,
          at: s.at,
          repId: s.repId,
          repName: s.repName,
          customer: s.customer || 'عميل نقدي عابر',
          total: s.total,
          method: s.method,
          geo: s.geo || null,
          distanceFromCustomerM: s.distanceFromCustomerM ?? null,
        }));
      const visits = (data.repVisits || [])
        .filter((v) => (!repId || v.repId === repId) && String(v.createdAt || '').slice(0, 10) === date)
        .map((v) => ({
          id: v.id,
          repId: v.repId,
          repName: v.repName,
          partyName: v.partyName,
          outcome: v.outcome,
          reason: v.reason,
          geo: v.geo || null,
          at: v.createdAt,
        }));
      const sos = (data.repSosEvents || []).filter((e) => (!repId || e.repId === repId) && e.date === date);
      return send(res, 200, { date, repId: repId || null, track, sales, visits, sos });
    }
    if (p === '/api/reps/attendance' && method === 'GET') {
      const repId = clean(url.searchParams.get('repId') || '', 80);
      const date = clean(url.searchParams.get('date') || '', 10);
      const shifts = (data.repShifts || [])
        .filter((s) => (!repId || s.repId === repId) && (!date || s.date === date))
        .slice(0, 200)
        .map((s) => ({
          ...s,
          salesCount: (data.sales || []).filter((x) => x.shiftId === s.id && !x.refunded).length,
          salesTotal: r2(
            (data.sales || [])
              .filter((x) => x.shiftId === s.id && !x.refunded)
              .reduce((a, x) => a + (Number(x.total) || 0), 0)
          ),
        }));
      return send(res, 200, { shifts });
    }
    if (p === '/api/reps/risk' && method === 'GET') {
      const repId = clean(url.searchParams.get('repId') || '', 80) || null;
      return send(res, 200, {
        items: computeRepRiskReport(data, repId),
        events: (data.repRiskEvents || []).filter((e) => !repId || e.repId === repId).slice(0, 100),
      });
    }
    if (p === '/api/reps/alerts' && method === 'GET') {
      return send(res, 200, { alerts: (data.repAlerts || []).slice(0, 150) });
    }
    if ((m = p.match(/^\/api\/reps\/sos\/([\w-]+)\/resolve$/)) && method === 'POST') {
      const s = (data.repSosEvents || []).find((x) => x.id === m[1]);
      if (!s) return send(res, 404, { error: 'تنبيه الطوارئ غير موجود' });
      s.resolved = true;
      s.resolvedAt = new Date().toISOString();
      s.resolvedBy = req.actor || 'owner';
      save();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/reps/credit-requests' && method === 'GET') {
      return send(res, 200, { creditRequests: (data.repCreditRequests || []).slice(0, 150) });
    }
    if ((m = p.match(/^\/api\/reps\/credit-requests\/([\w-]+)\/approve$/)) && method === 'POST') {
      const out = approveRepCreditRequest(data, { requestId: m[1], books, actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }
    if ((m = p.match(/^\/api\/reps\/credit-requests\/([\w-]+)\/reject$/)) && method === 'POST') {
      const b = await readJson(req);
      const out = rejectRepCreditRequest(data, { requestId: m[1], reason: b.reason, actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }

    if (p === '/api/reps/requests' && method === 'GET') {
      return send(res, 200, {
        requests: data.repStockRequests.slice(0, 150),
        transfers: data.repTransferRequests.slice(0, 150),
        returns: data.repReturns.slice(0, 150),
        creditRequests: (data.repCreditRequests || []).slice(0, 150),
      });
    }
    if ((m = p.match(/^\/api\/reps\/requests\/([\w-]+)\/approve$/)) && method === 'POST') {
      const b = await readJson(req);
      const out = approveRepStockRequest(data, {
        requestId: m[1],
        approvedItems: Array.isArray(b.items) ? b.items : null,
        fromWarehouseId: b.fromWarehouseId || null,
        actor: req.actor || 'owner',
      });
      save();
      return send(res, 200, out);
    }
    if ((m = p.match(/^\/api\/reps\/requests\/([\w-]+)\/reject$/)) && method === 'POST') {
      const b = await readJson(req);
      const out = rejectRepStockRequest(data, { requestId: m[1], reason: b.reason, actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }

    if (p === '/api/reps/transfers' && method === 'GET') {
      return send(res, 200, { transfers: data.repTransferRequests.slice(0, 150) });
    }
    if ((m = p.match(/^\/api\/reps\/transfers\/([\w-]+)\/approve$/)) && method === 'POST') {
      const out = approveRepTransferRequest(data, { transferId: m[1], actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }
    if ((m = p.match(/^\/api\/reps\/transfers\/([\w-]+)\/reject$/)) && method === 'POST') {
      const b = await readJson(req);
      const out = rejectRepTransferRequest(data, { transferId: m[1], reason: b.reason, actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }

    if (p === '/api/reps/returns' && method === 'GET') {
      return send(res, 200, { returns: data.repReturns.slice(0, 150) });
    }
    if ((m = p.match(/^\/api\/reps\/returns\/([\w-]+)\/approve$/)) && method === 'POST') {
      const out = approveRepReturn(data, { returnId: m[1], books, actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }
    if ((m = p.match(/^\/api\/reps\/returns\/([\w-]+)\/reject$/)) && method === 'POST') {
      const b = await readJson(req);
      const out = rejectRepReturn(data, { returnId: m[1], reason: b.reason, actor: req.actor || 'owner' });
      save();
      return send(res, 200, out);
    }

    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/settlement\/preview$/)) && method === 'GET') {
      return send(res, 200, previewRepSettlement(data, m[1]));
    }
    if ((m = p.match(/^\/api\/reps\/(rep-[\w-]+)\/settlement\/close$/)) && method === 'POST') {
      const b = await readJson(req);
      const out = closeRepSettlement(data, {
        repId: m[1],
        actualCash: Number(normDigits(b.actualCash ?? 0)),
        stockCounts: Array.isArray(b.stockCounts)
          ? b.stockCounts.map((row) => ({ productId: row.productId, actualQty: Number(normDigits(row.actualQty)) }))
          : [],
        returnMode: b.returnMode === 'carry_over' ? 'carry_over' : 'return_all',
        returnDamaged: b.returnDamaged !== false,
        payCommissionNow: b.payCommissionNow !== false,
        writeOffShortage: Boolean(b.writeOffShortage),
        note: clean(b.note, 300),
        approveVariance: Boolean(b.approveVariance),
        books,
        actor: req.actor || 'owner',
      });
      save();
      return send(res, 200, out);
    }
    if (p === '/api/reps/settlements' && method === 'GET') {
      const repId = url.searchParams.get('repId');
      const list = (data.repSettlements || []).filter((s) => !repId || s.repId === repId).slice(0, 100);
      return send(res, 200, { settlements: list });
    }

    if ((m = p.match(/^\/api\/reps\/alerts\/([\w-]+)\/read$/)) && method === 'POST') {
      const al = data.repAlerts.find((x) => x.id === m[1]);
      if (!al) return send(res, 404, { error: 'التنبيه غير موجود' });
      al.read = true;
      save();
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: 'مسار المناديب غير موجود' });
  };
}
