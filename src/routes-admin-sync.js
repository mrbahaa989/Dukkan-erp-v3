// Multi-device sync transport, QR/pairing code management, conflict resolution,
// and consolidated branch summary routes extracted from src/routes-admin.js.
import { send, readJson } from './http.js';
import { PERMS, ROLES } from './permissions.js';
import { recordAudit } from './audit-shifts.js';
import {
  acceptSyncBatch,
  pullSyncEvents,
  applyPendingSyncEvents,
  registerSyncDevice,
  listSyncDevices,
  revokeSyncDevice,
  createPairingCode,
  listActivePairingCodes,
  revokePairingCode,
  listSyncQueue,
  resolveSyncConflict,
  computeBranchesSummary,
} from './sync-protocol.js';
import { qrSvg } from './qr-svg.js';
import { resolveNetworkInfo } from './lan.js';
import { getRepByActor } from './field-reps.js';
import { assertRepDeviceAllowed } from './rep-security.js';

export function createAdminSyncHandlers({ data, env, save, books }) {
  return async function handleAdminSync(req, res, url, p, method, owner, ownerOnly) {
    let m;

    // ---- Multi-device & Cashier sync transport ----
    if (p.startsWith('/api/sync/')) {
      const perms = Array.isArray(req.perms) ? req.perms : owner ? Object.keys(PERMS) : [];
      // A verified rep phone may push its own offline queue (checked below), nothing else.
      const canSync = owner || perms.includes('sell') || Boolean(req.repDevice && p === '/api/sync/push');

      if (p === '/api/sync/devices' && method === 'GET') {
        if (!owner) return ownerOnly();
        return send(res, 200, { devices: listSyncDevices(data) });
      }
      if (p === '/api/sync/devices' && method === 'POST') {
        if (!owner) return ownerOnly();
        const body = await readJson(req);
        const role = ROLES[body.role] ? body.role : 'cashier';
        const devPerms = Array.isArray(body.perms) ? body.perms.filter((x) => PERMS[x]) : ROLES[role].perms;
        const created = registerSyncDevice(data, {
          deviceId: body.deviceId,
          label: body.label,
          role,
          perms: devPerms,
          warehouseId: body.warehouseId || '',
          createdBy: req.actor || 'owner',
        });
        if (!created.ok) return send(res, 400, { error: created.error });
        recordAudit(data, {
          action: 'sync.device.pair',
          entity: 'syncDevice',
          entityId: created.device?.id || '',
          actor: req.actor || 'owner',
          after: {
            label: created.device?.label,
            role,
            warehouseId: created.device?.warehouseId || null,
            perms: created.device?.perms,
          },
        });
        save();
        return send(res, 201, created);
      }
      if (p === '/api/sync/pair/codes' && method === 'GET') {
        if (!owner) return ownerOnly();
        return send(res, 200, { codes: listActivePairingCodes(data) });
      }
      if (p === '/api/sync/pair/code' && method === 'POST') {
        if (!owner) return ownerOnly();
        const body = await readJson(req);
        const role = ROLES[body.role] ? body.role : 'cashier';
        const devPerms = Array.isArray(body.perms) ? body.perms.filter((x) => PERMS[x]) : ROLES[role].perms;
        const created = createPairingCode(data, {
          label: body.label,
          role,
          perms: devPerms,
          warehouseId: body.warehouseId || '',
          createdBy: req.actor || 'owner',
        });
        const netInfo = resolveNetworkInfo(req, env);
        const basePath = req.saasTenant?.slug ? `/t/${req.saasTenant.slug}` : '';
        const pairingUrl = `${netInfo.primaryUrl}${basePath}/?pair=${created.code}#cloud`;
        let qr = '';
        try {
          qr = qrSvg(pairingUrl, { size: 176 }) || '';
        } catch {
          qr = '';
        }
        recordAudit(data, {
          action: 'sync.pair_code.create',
          entity: 'syncPairingCode',
          entityId: created.id,
          actor: req.actor || 'owner',
          after: { label: created.label, role, warehouseId: created.warehouseId || null, expiresAt: created.expiresAt },
        });
        save();
        return send(res, 201, {
          ...created,
          pairingUrl,
          qrSvg: qr,
          lanEnabled: netInfo.lanEnabled,
          lanUrls: netInfo.urls,
        });
      }
      if ((m = p.match(/^\/api\/sync\/pair\/codes\/(pair-[\w-]+)$/)) && method === 'DELETE') {
        if (!owner) return ownerOnly();
        const removed = revokePairingCode(data, m[1]);
        if (!removed) return send(res, 404, { error: 'رمز الإقران غير موجود أو مستخدم بالفعل.' });
        save();
        return send(res, 200, { ok: true });
      }
      if ((m = p.match(/^\/api\/sync\/devices\/([a-zA-Z0-9_-]{8,80})$/)) && method === 'DELETE') {
        if (!owner) return ownerOnly();
        const revoked = revokeSyncDevice(data, m[1]);
        if (!revoked) return send(res, 404, { error: 'الجهاز غير موجود.' });
        recordAudit(data, {
          action: 'sync.device.revoke',
          entity: 'syncDevice',
          entityId: m[1],
          actor: req.actor || 'owner',
          after: revoked,
        });
        save();
        return send(res, 200, { ok: true, device: revoked });
      }

      if (!canSync) {
        return send(res, 403, { error: 'مزامنة الكاشير تتطلب صلاحية البيع أو حساب المالك.' });
      }
      if (p === '/api/sync/push' && method === 'POST') {
        const body = await readJson(req);
        // Rep phones queue offline events under a browser-generated id: bind them to the verified
        // device and its own rep, and accept rep events only.
        if (req.repDevice && Array.isArray(body.events)) {
          if (body.events.some((e) => !String(e?.entity || '').startsWith('rep-')))
            return send(res, 403, { error: 'جهاز المندوب يزامن عمليات المندوب فقط.' });
          body.deviceId = req.syncDevice.id;
          body.events = body.events.map((e) => ({
            ...e,
            deviceId: req.syncDevice.id,
            payload: { ...e.payload, repId: req.repId },
          }));
        }
        // A rep signed in from a browser gets the same rights as on /api/rep/*: own profile, rep events only.
        let repId = req.repDevice ? req.repId : '';
        if (
          !repId &&
          !owner &&
          perms.includes('rep_sell') &&
          !perms.includes('reps') &&
          !perms.includes('accounting')
        ) {
          const rep = getRepByActor(data, { userId: req.userId || '', actorName: req.actor || '' });
          if (!rep) return send(res, 403, { error: 'لا يوجد ملف مندوب لهذا الحساب.' });
          try {
            assertRepDeviceAllowed(data, req, rep);
          } catch (err) {
            save();
            return send(res, err.status || 403, { error: err.message, code: err.code });
          }
          if ((body.events || []).some((e) => !String(e?.entity || '').startsWith('rep-')))
            return send(res, 403, { error: 'حساب المندوب يزامن عمليات المندوب فقط.' });
          repId = rep.id;
          if (Array.isArray(body.events))
            body.events = body.events.map((e) => ({ ...e, payload: { ...e.payload, repId } }));
        }
        // Never queue rep events from ordinary staff: an owner's bulk retry would apply them.
        if (
          !owner &&
          !repId &&
          !perms.includes('reps') &&
          (body.events || []).some((e) => String(e?.entity || '').startsWith('rep-'))
        ) {
          return send(res, 403, { error: 'حركات المندوب لازم تيجي من حساب المندوب.' });
        }
        const devId = req.syncDevice?.id || body.deviceId;
        if (req.syncDevice && body.deviceId && body.deviceId !== req.syncDevice.id) {
          return send(res, 403, { error: 'معرّف الجهاز لا يطابق رمز المزامنة.' });
        }
        const result = acceptSyncBatch(data, devId, body.events, {
          books,
          isOwner: owner,
          perms,
          userId: req.userId || '',
          repId,
          warehouseId: req.syncDevice?.warehouseId || '',
          actorName: req.actor || (owner ? 'owner' : 'cashier'),
        });
        if (result.status === 200) save();
        return send(res, result.status, result);
      }
      if (p === '/api/sync/pull' && method === 'GET') {
        const includeCost = owner || perms.includes('cost');
        const result = pullSyncEvents(
          data,
          url.searchParams.get('after') ?? '0',
          url.searchParams.get('limit') ?? '100',
          { includeCost }
        );
        return send(res, result.status, result);
      }
      if (p === '/api/sync/queue' && method === 'GET') {
        const includeCost = owner || perms.includes('cost');
        return send(res, 200, listSyncQueue(data, { includeCost, limit: url.searchParams.get('limit') ?? '50' }));
      }
      if ((m = p.match(/^\/api\/sync\/conflicts\/([0-9a-f-]{36})\/resolve$/i)) && method === 'POST') {
        if (!owner) return ownerOnly();
        const body = await readJson(req);
        const out = resolveSyncConflict(data, m[1], String(body.resolution || ''), {
          books,
          actorName: req.actor || 'owner',
        });
        if (!out.ok) return send(res, out.status || 400, { error: out.error });
        recordAudit(data, {
          action: `sync.conflict.${body.resolution}`,
          entity: 'syncEvent',
          entityId: m[1],
          actor: req.actor || 'owner',
          after: { productId: out.event.entityId, resolution: body.resolution },
        });
        save();
        return send(res, 200, { ok: true, event: out.event });
      }
      if (p === '/api/sync/apply-pending' && method === 'POST') {
        if (!owner) return ownerOnly();
        const result = applyPendingSyncEvents(data, { books, isOwner: true });
        if (result.applied > 0) save();
        return send(res, 200, { ok: true, ...result });
      }
      if (p === '/api/sync/status' && method === 'GET') {
        return send(res, 200, {
          ok: true,
          cursor: data.syncCursor,
          applied: data.syncEvents.filter((e) => e.status === 'applied').length,
          queued: data.syncEvents.filter((e) => e.status === 'pending_review').length,
          conflicts: data.syncEvents.filter((e) => e.status === 'conflict').length,
          devices: data.syncDevices.length,
          pairedDevices: data.syncDevices.filter((d) => Boolean(d.tokenHash) && !d.revoked).length,
          role: owner ? 'owner' : 'cashier',
          actor: req.actor || (owner ? 'owner' : 'staff'),
          mode: 'active-sync',
        });
      }
      return send(res, 404, { error: 'مسار المزامنة غير موجود.' });
    }

    if (p === '/api/branches/summary' && method === 'GET') {
      const perms = Array.isArray(req.perms) ? req.perms : owner ? Object.keys(PERMS) : [];
      if (!owner && !perms.includes('reports')) {
        return send(res, 403, { error: 'ملخص الفروع يتطلب صلاحية التقارير أو المالك.' });
      }
      return send(
        res,
        200,
        computeBranchesSummary(data, {
          from: url.searchParams.get('from') || '',
          to: url.searchParams.get('to') || '',
          branchId: url.searchParams.get('branchId') || '',
        })
      );
    }

    return false;
  };
}
