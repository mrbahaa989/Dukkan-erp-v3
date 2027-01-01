// HTTP REST routes for Field Sales Reps (Van Sales) management (/api/reps/*)
// and mobile rep self-service (/api/rep/*).
import { send, readJson } from './http.js';
import { getWarehouseStock } from './warehouses.js';
import { getEffectivePrice } from './growth-suite.js';
import { buildEscPosInvoice } from './escpos.js';
import { round2 as r2 } from './money.js';
import { dayIn, resolveShopTimeZone, todayIn } from './day.js';
import {
  ensureFieldReps,
  getRepById,
  getRepByActor,
  createRepStockRequest,
  createRepTransferRequest,
  listRepCustomers,
  createRepCustomer,
  recordRepVisit,
  createRepSale,
  recordRepCollection,
  recordRepReturn,
  recordRepExpense,
  getRepInventorySummary,
  computeRepPeriodMetrics,
  NO_SALE_REASONS,
  EXPENSE_KINDS,
} from './field-reps.js';
import {
  assertRepDeviceAllowed,
  getActiveRepShift,
  startRepShift,
  endRepShift,
  recordRepLocationPing,
  triggerRepSos,
  getRepAppRelease,
} from './rep-security.js';
import { createRepsOwnerHandler } from './routes-reps-owner.js';

export function createRepsHandlers({
  data,
  clean,
  normDigits,
  save,
  books,
  env = process.env,
  revokeUserSessions = null,
}) {
  function resolveActiveRep(req, url, body = {}) {
    const isOwner = Boolean(req.isOwner);
    const requestedRepId = clean(body.repId || url.searchParams.get('repId') || '', 80);
    if (isOwner && requestedRepId) {
      const rep = getRepById(data, requestedRepId);
      if (rep) return rep;
    }
    const found = getRepByActor(data, {
      userId: req.userId || '',
      actorName: req.actor || '',
      warehouseId: req.syncDevice?.warehouseId || '',
    });
    if (found) return found;
    if (isOwner && data.repProfiles.length > 0) {
      return data.repProfiles.find((r) => r.active !== false) || null;
    }
    return null;
  }

  const handleRepsOwner = createRepsOwnerHandler({
    data,
    clean,
    normDigits,
    save,
    books,
    env,
    revokeUserSessions,
  });

  return async function handleReps(req, res, url, p, method, who) {
    if (!p.startsWith('/api/reps') && !p.startsWith('/api/rep/') && p !== '/api/rep') return false;
    ensureFieldReps(data);

    // ---------- Owner / Manager Routes (/api/reps/*) ----------
    if (p.startsWith('/api/reps')) {
      return handleRepsOwner(req, res, url, p, method, who);
    }

    // ---------- Field Rep Mobile Self-Service Routes (/api/rep/*) ----------
    if (p.startsWith('/api/rep/')) {
      const b = method !== 'GET' ? await readJson(req) : {};
      const rep = resolveActiveRep(req, url, b);
      if (!rep) {
        return send(res, 404, {
          error: 'لا يوجد ملف مندوب مرتبط بهذا الحساب بعد. اطلب من المالك إنشاء حساب مندوب وربطه بك.',
        });
      }
      // Enforce single-device binding lock (skip only for owner previewing)
      assertRepDeviceAllowed(data, req, rep);

      if (p === '/api/rep/shift/start' && method === 'POST') {
        const out = startRepShift(data, {
          repId: rep.id,
          geo: b.geo || null,
          isMock: Boolean(b.isMock || b.geo?.isMock),
          consentAccepted: Boolean(b.consentAccepted),
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }
      if (p === '/api/rep/shift/end' && method === 'POST') {
        const out = endRepShift(data, {
          repId: rep.id,
          geo: b.geo || null,
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, 200, out);
      }
      if (p === '/api/rep/location' && method === 'POST') {
        const pings = Array.isArray(b.pings) ? b.pings.slice(0, 50) : [b];
        const results = [];
        for (const pg of pings) {
          results.push(
            recordRepLocationPing(data, {
              repId: rep.id,
              lat: pg.lat ?? pg.geo?.lat,
              lng: pg.lng ?? pg.geo?.lng,
              accuracy: pg.accuracy ?? pg.geo?.accuracy,
              speed: pg.speed ?? pg.geo?.speed,
              isMock: Boolean(pg.isMock || pg.geo?.isMock),
              battery: pg.battery,
              capturedAt: pg.capturedAt || pg.geo?.capturedAt,
              clientId: pg.clientId || null,
            })
          );
        }
        save();
        const blocked = results.find((r) => r.blocked);
        return send(
          res,
          blocked ? 403 : 200,
          blocked ? { ...blocked, results } : { ok: true, results, mockLocationLocked: Boolean(rep.mockLocationLocked) }
        );
      }
      if (p === '/api/rep/sos' && method === 'POST') {
        const out = triggerRepSos(data, {
          repId: rep.id,
          geo: b.geo || null,
          note: b.note || '',
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }
      if (p === '/api/rep/credit-requests' && method === 'GET') {
        return send(res, 200, {
          creditRequests: (data.repCreditRequests || []).filter((c) => c.repId === rep.id).slice(0, 50),
        });
      }

      if (p === '/api/rep/me' && method === 'GET') {
        const inv = getRepInventorySummary(data, rep.id);
        const metrics = computeRepPeriodMetrics(data, rep);
        const customers = listRepCustomers(data, rep.id, { includeAll: true });
        const shopTz = resolveShopTimeZone(data);
        const todayIso = todayIn(shopTz);
        const todayVisits = (data.repVisits || []).filter(
          (v) => v.repId === rep.id && v.createdAt && dayIn(shopTz, v.createdAt) === todayIso
        );
        const peers = data.repProfiles
          .filter((r) => r.active !== false && r.id !== rep.id)
          .map((r) => ({ id: r.id, code: r.code, name: r.name }));
        const activeShift = getActiveRepShift(data, rep.id);
        return send(res, 200, {
          rep: {
            id: rep.id,
            code: rep.code,
            name: rep.name,
            phone: rep.phone,
            vehicle: rep.vehicle,
            commissionRate: rep.commissionRate,
            maxDiscountPercent: rep.maxDiscountPercent,
            dailyTarget: r2(rep.dailyTarget || 0),
            separateDamaged: rep.separateDamaged,
            requireOwnerApprovalForDamaged: rep.requireOwnerApprovalForDamaged,
            strictVarianceLock: rep.strictVarianceLock,
            cashVarianceBalance: r2(rep.cashVarianceBalance || 0),
            commissionPayableBalance: r2(rep.commissionPayableBalance || 0),
            lastSettlementAt: rep.lastSettlementAt,
            mockLocationLocked: Boolean(rep.mockLocationLocked),
            trackingConsentAt: rep.trackingConsentAt || null,
            boundDeviceLabel: rep.boundDeviceLabel || '',
          },
          activeShift,
          appRelease: getRepAppRelease(env),
          settings: {
            requireCreditApproval: data.repSettings?.requireCreditApproval !== false,
            blockMockLocation: data.repSettings?.blockMockLocation !== false,
            requireSaleGeo: Boolean(data.repSettings?.requireSaleGeo),
          },
          metrics,
          inventory: inv.items,
          inventoryTotals: inv.totals,
          customers,
          todayVisits,
          requests: data.repStockRequests.filter((r) => r.repId === rep.id).slice(0, 30),
          transfers: data.repTransferRequests
            .filter((t) => t.fromRepId === rep.id || t.toRepId === rep.id)
            .slice(0, 30),
          returns: data.repReturns.filter((r) => r.repId === rep.id).slice(0, 30),
          creditRequests: (data.repCreditRequests || []).filter((c) => c.repId === rep.id).slice(0, 30),
          expenses: data.repExpenses.filter((e) => e.repId === rep.id && !e.repSettlementId).slice(0, 40),
          recentSales: (data.sales || [])
            .filter((s) => s.repId === rep.id)
            .slice(0, 30)
            .map((s) => ({
              id: s.id,
              no: s.no,
              at: s.at,
              total: s.total,
              method: s.method,
              paid: s.paid,
              creditAmount: s.creditAmount,
              customer: s.customer,
              items: s.items,
              discount: s.discount,
              tax: s.tax,
              subtotal: s.subtotal,
              geo: s.geo || null,
              creditOverrideWarning: s.creditOverrideWarning,
              creditOverrideMessage: s.creditOverrideMessage,
            })),
          peers,
          allReps: req.isOwner
            ? data.repProfiles.filter((r) => r.active !== false).map((r) => ({ id: r.id, code: r.code, name: r.name }))
            : [],
          noSaleReasons: NO_SALE_REASONS,
          expenseKinds: EXPENSE_KINDS,
        });
      }

      if (p === '/api/rep/catalog' && method === 'GET') {
        const products = (data.products || [])
          .filter((pr) => pr.active !== false)
          .map((pr) => ({
            id: pr.id,
            name: pr.name,
            sku: pr.sku || '',
            barcode: pr.barcode || '',
            unit: pr.unit || 'قطعة',
            price: r2(getEffectivePrice(pr)),
            vanStock: getWarehouseStock(pr, rep.vanWarehouseId),
            damagedStock: getWarehouseStock(pr, rep.damagedWarehouseId),
            unitConversions: Array.isArray(pr.unitConversions) ? pr.unitConversions : [],
          }));
        return send(res, 200, { products });
      }

      if (p === '/api/rep/customers' && method === 'GET') {
        return send(res, 200, { customers: listRepCustomers(data, rep.id, { includeAll: true }) });
      }
      if (p === '/api/rep/customers' && method === 'POST') {
        const out = createRepCustomer(data, {
          repId: rep.id,
          payload: b,
          books,
          actor: req.actor || rep.name,
          clientId: b.clientId || null,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/visits' && method === 'POST') {
        const out = recordRepVisit(data, {
          repId: rep.id,
          partyId: b.partyId,
          outcome: b.outcome,
          reason: b.reason,
          note: b.note,
          geo: b.geo || null,
          checkInAt: b.checkInAt,
          checkOutAt: b.checkOutAt,
          saleId: b.saleId || null,
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/requests' && method === 'POST') {
        const items = Array.isArray(b.items) ? b.items.map((it) => ({ ...it, qty: Number(normDigits(it.qty)) })) : [];
        const out = createRepStockRequest(data, {
          repId: rep.id,
          items,
          note: b.note,
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/transfers' && method === 'POST') {
        const items = Array.isArray(b.items) ? b.items.map((it) => ({ ...it, qty: Number(normDigits(it.qty)) })) : [];
        const out = createRepTransferRequest(data, {
          fromRepId: rep.id,
          toRepId: b.toRepId,
          items,
          note: b.note,
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/sales' && method === 'POST') {
        const items = Array.isArray(b.items)
          ? b.items.map((it) => ({
              ...it,
              qty: Number(normDigits(it.qty)),
              ...(it.price !== undefined && it.price !== '' ? { price: Number(normDigits(it.price)) } : {}),
            }))
          : [];
        const out = createRepSale(data, {
          repId: rep.id,
          payload: {
            ...b,
            items,
            discount: b.discount !== undefined ? Number(normDigits(b.discount)) : 0,
            paid: b.paid !== undefined && b.paid !== '' ? Number(normDigits(b.paid)) : undefined,
          },
          books,
          actor: req.actor || rep.name,
          clientId: b.clientId || null,
          isOwner: Boolean(req.isOwner),
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/collections' && method === 'POST') {
        const out = recordRepCollection(data, {
          repId: rep.id,
          partyId: b.partyId,
          amount: Number(normDigits(b.amount)),
          method: b.method,
          note: b.note,
          ref: b.ref,
          clientId: b.clientId || null,
          books,
          actor: req.actor || rep.name,
          isOwner: Boolean(req.isOwner),
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/returns' && method === 'POST') {
        const items = Array.isArray(b.items) ? b.items.map((it) => ({ ...it, qty: Number(normDigits(it.qty)) })) : [];
        const out = recordRepReturn(data, {
          repId: rep.id,
          partyId: b.partyId || null,
          items,
          condition: b.condition,
          refundMethod: b.refundMethod,
          note: b.note,
          clientId: b.clientId || null,
          books,
          actor: req.actor || rep.name,
          isOwner: Boolean(req.isOwner),
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/expenses' && method === 'POST') {
        const out = recordRepExpense(data, {
          repId: rep.id,
          kind: b.kind,
          amount: Number(normDigits(b.amount)),
          note: b.note,
          receiptRef: b.receiptRef,
          clientId: b.clientId || null,
          actor: req.actor || rep.name,
        });
        save();
        return send(res, out.duplicate ? 200 : 201, out);
      }

      if (p === '/api/rep/settlements' && method === 'GET') {
        return send(res, 200, {
          settlements: (data.repSettlements || []).filter((s) => s.repId === rep.id).slice(0, 40),
        });
      }

      if (p === '/api/rep/print/escpos' && method === 'POST') {
        const sale = b.saleId
          ? (data.sales || []).find((s) => s.id === b.saleId && s.repId === rep.id)
          : b.sale || null;
        if (!sale) return send(res, 404, { error: 'الفاتورة غير موجودة' });
        const ticket = buildEscPosInvoice({
          businessName: data.settings?.businessName || 'DUKKAN ERP',
          phone: data.settings?.phone || '',
          currency: data.settings?.currency || 'EGP',
          printerMode: b.printerMode === 'thermal' ? 'thermal' : 'thermal58',
          sale,
          repName: rep.name,
          qrText: b.qrText || '',
        });
        return send(res, 200, {
          ok: true,
          base64: ticket.base64,
          bytes: ticket.bytes,
          lineWidth: ticket.lineWidth,
          printerMode: ticket.printerMode,
        });
      }

      return send(res, 404, { error: 'مسار تطبيق المندوب غير موجود' });
    }

    return false;
  };
}
