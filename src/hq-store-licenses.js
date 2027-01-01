// Broadcast notices, audit log listing, and license registry helpers for Dukkan HQ store.
import crypto from 'node:crypto';

export function createHqLicensesAndBroadcasts({ stmt, audit, cleanStr, safeInt, ALLOWED_PLANS }) {
  function createBroadcast(input = {}, actor = 'hq-admin') {
    const title = cleanStr(input.title, 120);
    const message = cleanStr(input.message, 800);
    if (!title || !message) return { ok: false, status: 400, error: 'العنوان ونص الرسالة مطلوبان.' };
    const severity = ['info', 'warning', 'critical'].includes(input.severity) ? input.severity : 'info';
    const targetPlan = ALLOWED_PLANS.has(input.targetPlan) ? input.targetPlan : 'all';
    const targetInstanceId = cleanStr(input.targetInstanceId, 80);
    const expiresAt = input.expiresAt ? String(input.expiresAt) : '';
    const id = `bc_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    stmt.insertBroadcast.run(id, title, message, severity, targetPlan, targetInstanceId, expiresAt, now);
    audit(actor, 'broadcast.create', targetInstanceId || targetPlan, { id, title, severity });
    return {
      ok: true,
      broadcast: {
        id,
        title,
        message,
        severity,
        targetPlan,
        targetInstanceId,
        active: true,
        expiresAt: expiresAt || null,
        createdAt: now,
      },
    };
  }

  function listBroadcasts() {
    return stmt.listBroadcasts.all().map((b) => ({
      id: b.id,
      title: b.title,
      message: b.message,
      severity: b.severity,
      targetPlan: b.target_plan,
      targetInstanceId: b.target_instance_id,
      active: Boolean(b.active),
      expiresAt: b.expires_at || null,
      createdAt: b.created_at,
    }));
  }

  function deleteBroadcast(id, actor = 'hq-admin') {
    stmt.deleteBroadcast.run(id);
    audit(actor, 'broadcast.delete', id, {});
    return true;
  }

  function listAudit(limit = 50) {
    return stmt.listAudit.all(Math.min(200, Math.max(1, safeInt(limit, 50)))).map((r) => {
      let detail = {};
      try {
        detail = JSON.parse(r.detail_json || '{}');
      } catch {
        detail = {};
      }
      return { id: r.id, actor: r.actor, action: r.action, targetId: r.target_id, detail, createdAt: r.created_at };
    });
  }

  function recordLicense(input = {}, actor = 'hq-admin') {
    const id = cleanStr(input.id || `LIC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, 60);
    const shopName = cleanStr(input.shopName || input.shop, 120);
    if (!shopName) return { ok: false, status: 400, error: 'اسم المحل أو العميل مطلوب.' };
    const storeCode = cleanStr(input.storeCode || '', 40).toUpperCase();
    const plan = ALLOWED_PLANS.has(input.plan) ? input.plan : 'enterprise';
    const days = Math.max(1, Math.min(3650, safeInt(input.days, 365)));
    const expiresAt =
      input.expiresAt && !Number.isNaN(Date.parse(input.expiresAt))
        ? new Date(input.expiresAt).toISOString()
        : new Date(Date.now() + days * 86400000).toISOString();
    const maxBranches = input.maxBranches != null && Number(input.maxBranches) > 0 ? safeInt(input.maxBranches) : null;
    const maxUsers = input.maxUsers != null && Number(input.maxUsers) > 0 ? safeInt(input.maxUsers) : null;
    const status = ['issued', 'pending_sign', 'revoked'].includes(input.status) ? input.status : 'pending_sign';
    const signedPreview = cleanStr(input.signedPreview || '', 120);
    const note = cleanStr(input.note || '', 240);
    const payload = input.payload || {
      id,
      shop: shopName,
      ...(storeCode ? { storeCode } : {}),
      plan,
      issuedAt: new Date().toISOString(),
      expires: expiresAt,
      ...(maxBranches ? { maxBranches } : {}),
      ...(maxUsers ? { maxUsers } : {}),
    };
    const now = new Date().toISOString();
    stmt.insertLicense.run(
      id,
      storeCode,
      shopName,
      plan,
      status,
      days,
      expiresAt,
      maxBranches,
      maxUsers,
      signedPreview,
      JSON.stringify(payload),
      note,
      actor,
      now
    );
    audit(actor, 'license.create', id, { shopName, storeCode, plan, status, expiresAt });
    return {
      ok: true,
      license: {
        id,
        storeCode,
        shopName,
        plan,
        status,
        days,
        expiresAt,
        maxBranches,
        maxUsers,
        signedPreview,
        payload,
        note,
        createdBy: actor,
        createdAt: now,
        revokedAt: null,
      },
    };
  }

  function listLicenses(limit = 100) {
    return stmt.listLicenses.all(Math.min(300, Math.max(1, safeInt(limit, 100)))).map((r) => {
      let payload = {};
      try {
        payload = JSON.parse(r.payload_json || '{}');
      } catch {
        payload = {};
      }
      return {
        id: r.id,
        storeCode: r.store_code || '',
        shopName: r.shop_name,
        plan: r.plan,
        status: r.status,
        days: r.days,
        expiresAt: r.expires_at,
        maxBranches: r.max_branches ?? null,
        maxUsers: r.max_users ?? null,
        signedPreview: r.signed_preview || '',
        payload,
        note: r.note || '',
        createdBy: r.created_by || 'hq-admin',
        createdAt: r.created_at,
        revokedAt: r.revoked_at || null,
      };
    });
  }

  function revokeLicense(id, actor = 'hq-admin') {
    const existing = stmt.getLicenseById.get(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    stmt.revokeLicense.run(now, id);
    audit(actor, 'license.revoke', id, { storeCode: existing.store_code, shopName: existing.shop_name });
    return { ok: true, id, status: 'revoked', revokedAt: now };
  }

  return {
    createBroadcast,
    listBroadcasts,
    deleteBroadcast,
    listAudit,
    recordLicense,
    listLicenses,
    revokeLicense,
  };
}
