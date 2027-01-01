// Field rep customer scoping, route planning, customer creation, and GPS visit logging.
// Extracted from field-reps.js to keep core sales/custody logic focused and readable.
import crypto from 'node:crypto';
import { recordAudit } from './audit-shifts.js';
import { round2 as r2 } from './money.js';

/**
 * @param {{
 *   ensureFieldReps: (data: any) => any,
 *   getRepById: (data: any, repId: string) => any,
 *   clean: (v: unknown, max?: number) => string,
 *   normPhone: (v: unknown) => string,
 *   fail: (status: number, message: string, extra?: Record<string, any>) => Error,
 *   nextSeq: (data: any, key: string, floor?: number) => number,
 * }} deps
 */
export function createRepCustomers({ ensureFieldReps, getRepById, clean, normPhone, fail, nextSeq }) {
  function getRepCustomerIds(data, repId) {
    ensureFieldReps(data);
    const set = new Set();
    for (const p of data.parties || []) {
      if (p && p.type === 'customer' && p.active !== false && p.assignedRepId === repId) set.add(p.id);
    }
    const route = data.repRoutes.find((r) => r.repId === repId);
    if (route && Array.isArray(route.stops)) {
      for (const s of route.stops) if (s.partyId) set.add(s.partyId);
    }
    return set;
  }

  function listRepCustomers(data, repId, { includeAll = false } = {}) {
    const ids = getRepCustomerIds(data, repId);
    const route = data.repRoutes.find((r) => r.repId === repId);
    const orderMap = new Map();
    if (route && Array.isArray(route.stops)) {
      route.stops.forEach((s, idx) =>
        orderMap.set(s.partyId, { order: Number(s.order) || idx + 1, day: s.day || 'all' })
      );
    }
    return (data.parties || [])
      .filter((p) => p && p.type === 'customer' && p.active !== false && (includeAll || ids.has(p.id)))
      .map((p) => {
        const assigned = ids.has(p.id);
        const meta = orderMap.get(p.id) || { order: 999, day: 'all' };
        return {
          id: p.id,
          code: p.code || '',
          name: p.name,
          phone: p.phone || '',
          address: p.address || '',
          city: p.city || '',
          geo: p.geo || null,
          balance: r2(p.balance || 0),
          creditLimit: r2(p.creditLimit || 0),
          assigned,
          routeOrder: meta.order,
          routeDay: meta.day,
        };
      })
      .sort(
        (a, b) =>
          (a.assigned === b.assigned ? 0 : a.assigned ? -1 : 1) ||
          a.routeOrder - b.routeOrder ||
          a.name.localeCompare(b.name, 'ar')
      );
  }

  function assertCustomerAssignedToRep(data, _rep, partyId) {
    const p = (data.parties || []).find((x) => x.id === partyId && x.type === 'customer' && x.active !== false);
    if (!p) throw fail(404, 'العميل غير موجود');
    return p;
  }

  function setRepRoute(data, { repId, stops = [], actor = 'owner' }) {
    const rep = getRepById(data, repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');
    const normalized = [];
    const seen = new Set();
    for (let i = 0; i < (Array.isArray(stops) ? stops.length : 0); i++) {
      const s = stops[i];
      const partyId = clean(s.partyId, 80);
      if (!partyId || seen.has(partyId)) continue;
      const p = (data.parties || []).find((x) => x.id === partyId && x.type === 'customer' && x.active !== false);
      if (!p) continue;
      seen.add(partyId);
      p.assignedRepId = rep.id;
      normalized.push({
        partyId: p.id,
        name: p.name,
        order: Number.isFinite(Number(s.order)) && Number(s.order) > 0 ? Math.round(Number(s.order)) : i + 1,
        day: clean(s.day || 'all', 16),
      });
    }
    normalized.sort((a, b) => a.order - b.order);
    let route = data.repRoutes.find((r) => r.repId === rep.id);
    if (!route) {
      route = { repId: rep.id, stops: normalized, updatedAt: new Date().toISOString() };
      data.repRoutes.push(route);
    } else {
      route.stops = normalized;
      route.updatedAt = new Date().toISOString();
    }
    recordAudit(data, {
      action: 'rep.route.update',
      entity: 'repRoute',
      entityId: rep.id,
      actor,
      after: { stopsCount: normalized.length },
    });
    return route;
  }

  function assignCustomerToRep(data, { repId, partyId, assigned = true, actor = 'owner' }) {
    const rep = getRepById(data, repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');
    const p = (data.parties || []).find((x) => x.id === partyId && x.type === 'customer');
    if (!p) throw fail(404, 'العميل غير موجود');
    if (assigned) {
      p.assignedRepId = rep.id;
      let route = data.repRoutes.find((r) => r.repId === rep.id);
      if (!route) {
        route = { repId: rep.id, stops: [], updatedAt: new Date().toISOString() };
        data.repRoutes.push(route);
      }
      if (!route.stops.some((s) => s.partyId === p.id)) {
        route.stops.push({ partyId: p.id, name: p.name, order: route.stops.length + 1, day: 'all' });
      }
    } else {
      if (p.assignedRepId === rep.id) p.assignedRepId = null;
      const route = data.repRoutes.find((r) => r.repId === rep.id);
      if (route) route.stops = route.stops.filter((s) => s.partyId !== p.id);
    }
    recordAudit(data, {
      action: assigned ? 'rep.customer.assign' : 'rep.customer.unassign',
      entity: 'party',
      entityId: p.id,
      actor,
      after: { repId: rep.id, assigned },
    });
    return p;
  }

  /** @param {any} data @param {any} opts */
  function createRepCustomer(data, { repId, payload = {}, books = null, actor = 'rep', clientId = null }) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود');
    if (clientId) {
      const dupClient = (data.parties || []).find((x) => x.clientId === clientId);
      if (dupClient) return { party: dupClient, duplicate: true };
    }
    const name = clean(payload.name, 120);
    if (!name) throw fail(400, 'اسم العميل مطلوب');
    const phone = clean(normPhone(payload.phone), 40);
    const existingPhone =
      phone && data.parties.find((p) => p.type === 'customer' && p.phone === phone && p.active !== false);
    if (existingPhone) {
      throw fail(409, `رقم الهاتف مسجل بالفعل باسم: ${existingPhone.name}`, {
        code: 'duplicate',
        partyId: existingPhone.id,
      });
    }
    const geo =
      payload.geo && Number.isFinite(Number(payload.geo.lat)) && Number.isFinite(Number(payload.geo.lng))
        ? { lat: Number(Number(payload.geo.lat).toFixed(6)), lng: Number(Number(payload.geo.lng).toFixed(6)) }
        : Number.isFinite(Number(payload.lat)) && Number.isFinite(Number(payload.lng))
          ? { lat: Number(Number(payload.lat).toFixed(6)), lng: Number(Number(payload.lng).toFixed(6)) }
          : null;

    let party;
    if (books && typeof books.createParty === 'function') {
      party = books.createParty(
        {
          type: 'customer',
          name,
          phone,
          address: clean(payload.address, 200),
          city: clean(payload.city, 60),
          notes: clean(payload.notes, 400),
          creditLimit: Math.max(0, r2(payload.creditLimit || 0)),
          openingBalance: 0,
          force: true,
        },
        actor
      );
    } else {
      party = {
        id: crypto.randomUUID(),
        code: `CUS-${nextSeq(data, 'party_customer', data.parties.filter((p) => p.type === 'customer').length)}`,
        type: 'customer',
        name,
        phone,
        address: clean(payload.address, 200),
        city: clean(payload.city, 60),
        notes: clean(payload.notes, 400),
        creditLimit: Math.max(0, r2(payload.creditLimit || 0)),
        openingBalance: 0,
        balance: 0,
        active: true,
        createdAt: new Date().toISOString(),
      };
      data.parties.push(party);
    }
    party.assignedRepId = rep.id;
    party.createdByRepId = rep.id;
    if (geo) party.geo = geo;
    if (clientId) party.clientId = clientId;
    let route = data.repRoutes.find((r) => r.repId === rep.id);
    if (!route) {
      route = { repId: rep.id, stops: [], updatedAt: new Date().toISOString() };
      data.repRoutes.push(route);
    }
    route.stops.push({ partyId: party.id, name: party.name, order: route.stops.length + 1, day: 'all' });
    return { party };
  }

  /**
   * @param {any} data
   * @param {{ repId: any, partyId: any, outcome?: string, reason?: string, note?: string, geo?: any, checkInAt?: any, checkOutAt?: any, saleId?: any, clientId?: any, actor?: string }} input
   */
  function recordRepVisit(
    data,
    {
      repId,
      partyId,
      outcome = 'no_sale',
      reason = '',
      note = '',
      geo = null,
      checkInAt = null,
      checkOutAt = null,
      saleId = null,
      clientId = null,
      actor = 'rep',
    }
  ) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود');
    if (clientId) {
      const dup = data.repVisits.find((v) => v.clientId === clientId);
      if (dup) return { visit: dup, duplicate: true };
    }
    const party = assertCustomerAssignedToRep(data, rep, partyId);
    const validOutcome = ['sale', 'collection', 'return', 'no_sale'].includes(outcome) ? outcome : 'no_sale';
    const cleanReason = clean(reason, 120);
    if (validOutcome === 'no_sale' && !cleanReason) {
      throw fail(400, 'اذكر سبب عدم البيع لتسجيل الزيارة');
    }
    const safeGeo =
      geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lng))
        ? { lat: Number(Number(geo.lat).toFixed(6)), lng: Number(Number(geo.lng).toFixed(6)) }
        : null;

    const visit = {
      id: crypto.randomUUID(),
      repId: rep.id,
      repName: rep.name,
      partyId: party.id,
      partyName: party.name,
      outcome: validOutcome,
      reason: cleanReason,
      note: clean(note, 260),
      geo: safeGeo,
      saleId: saleId || null,
      checkInAt: checkInAt || new Date().toISOString(),
      checkOutAt: checkOutAt || new Date().toISOString(),
      clientId: clientId || null,
      createdAt: new Date().toISOString(),
    };
    data.repVisits.unshift(visit);
    if (data.repVisits.length > 50000) data.repVisits.length = 50000;
    recordAudit(data, {
      action: 'rep.visit.create',
      entity: 'repVisit',
      entityId: visit.id,
      actor,
      after: { repId: rep.id, partyId: party.id, outcome: validOutcome },
    });
    return { visit };
  }

  return {
    getRepCustomerIds,
    listRepCustomers,
    assertCustomerAssignedToRep,
    setRepRoute,
    assignCustomerToRep,
    createRepCustomer,
    recordRepVisit,
  };
}
