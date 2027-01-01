// Field Rep Attendance/Shifts, Live GPS Tracking, Mock Location Detection,
// SOS Emergency, Rule-Based Risk Scoring, and App Release metadata.
import crypto from 'node:crypto';
import { recordAudit } from './audit-shifts.js';
import { ensureSyncState } from './sync-devices.js';
import { round2 as r2 } from './money.js';
import { resolveShopTimeZone, todayIn } from './day.js';

const clean = (v, max = 160) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export const MAX_REALISTIC_SPEED_KMH = 120;
export const FAR_FROM_CUSTOMER_METERS = 500;

/** @param {any} data */
export function ensureRepSecurityState(data) {
  ensureSyncState(data);
  if (!Array.isArray(data.repPairingCodes)) data.repPairingCodes = [];
  if (!Array.isArray(data.repShifts)) data.repShifts = [];
  if (!Array.isArray(data.repLocations)) data.repLocations = [];
  if (!Array.isArray(data.repCreditRequests)) data.repCreditRequests = [];
  if (!Array.isArray(data.repSosEvents)) data.repSosEvents = [];
  if (!Array.isArray(data.repRiskEvents)) data.repRiskEvents = [];
  return data;
}

/** @param {any} data @param {any} alert */
export function pushAlert(
  data,
  { repId = null, repName = '', kind = 'info', severity = 'warn', message = '', refId = null, geo = null }
) {
  if (!Array.isArray(data.repAlerts)) data.repAlerts = [];
  const rec = {
    id: crypto.randomUUID(),
    repId,
    repName: clean(repName, 80),
    kind: clean(kind, 40),
    severity: ['info', 'warn', 'bad'].includes(severity) ? severity : 'warn',
    message: clean(message, 280),
    refId,
    ...(geo ? { geo } : {}),
    read: false,
    at: new Date().toISOString(),
  };
  data.repAlerts.unshift(rec);
  if (data.repAlerts.length > 800) data.repAlerts.length = 800;
  return rec;
}

/** @param {any} raw */
export function normalizeGeo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = Number(raw.lat ?? raw.latitude);
  const lng = Number(raw.lng ?? raw.lon ?? raw.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const accRaw = raw.accuracy ?? raw.geoAccuracy;
  const spdRaw = raw.speed;
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    ...(Number.isFinite(Number(accRaw)) && Number(accRaw) >= 0 ? { accuracy: Math.round(Number(accRaw)) } : {}),
    ...(Number.isFinite(Number(spdRaw)) && Number(spdRaw) >= 0 ? { speed: r2(Number(spdRaw)) } : {}),
    capturedAt:
      raw.capturedAt && !Number.isNaN(Date.parse(raw.capturedAt))
        ? new Date(raw.capturedAt).toISOString()
        : new Date().toISOString(),
  };
}

/** Haversine distance in meters between two {lat, lng} points. */
export function haversineMeters(a, b) {
  if (!a || !b) return null;
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h))));
}

/** @param {any} data @param {any} evt */
export function pushRiskEvent(
  data,
  { repId, repName = '', kind, weight = 10, message = '', geo = null, refId = null }
) {
  ensureRepSecurityState(data);
  const rec = {
    id: crypto.randomUUID(),
    repId,
    repName: clean(repName, 80),
    kind: clean(kind, 40),
    weight: Math.max(0, Math.min(100, Number(weight) || 0)),
    message: clean(message, 260),
    geo: geo || null,
    refId: refId || null,
    at: new Date().toISOString(),
  };
  data.repRiskEvents.unshift(rec);
  if (data.repRiskEvents.length > 5000) data.repRiskEvents.length = 5000;
  return rec;
}

// ---------- Attendance / Work Shifts ----------

/** @param {any} data @param {string} repId */
export function getActiveRepShift(data, repId) {
  ensureRepSecurityState(data);
  return data.repShifts.find((s) => s && s.repId === repId && s.status === 'active') || null;
}

/** @param {any} data @param {any} opts */
export function startRepShift(
  data,
  { repId, geo = null, isMock = false, consentAccepted = false, clientId = null, actor = 'rep' }
) {
  ensureRepSecurityState(data);
  const rep = (data.repProfiles || []).find((r) => r.id === repId && r.active !== false);
  if (!rep) throw fail(404, 'المندوبة غير موجودة');
  if (clientId) {
    const dup = data.repShifts.find((s) => s.clientId === clientId);
    if (dup) return { shift: dup, duplicate: true };
  }
  const safeGeo = normalizeGeo(geo);
  if (isMock) {
    rep.mockLocationLocked = true;
    rep.mockLocationDetectedAt = new Date().toISOString();
    pushRiskEvent(data, {
      repId: rep.id,
      repName: rep.name,
      kind: 'mock_location',
      weight: 35,
      message: 'اكتشاف موقع وهمي أثناء بدء اليوم',
      geo: safeGeo,
    });
    pushAlert(data, {
      repId: rep.id,
      repName: rep.name,
      kind: 'mock_location',
      severity: 'bad',
      message: `تنبيه: تم رصد موقع وهمي (Fake GPS) على جهاز ${rep.name} عند بدء اليوم!`,
      geo: safeGeo,
    });
    throw fail(403, 'تم اكتشاف موقع وهمي (Fake GPS). أغلقه أولًا ثم ابدأ اليوم.', { code: 'mock_location' });
  }
  const existing = getActiveRepShift(data, rep.id);
  if (existing) return { shift: existing, alreadyActive: true };

  if (!rep.trackingConsentAt && !consentAccepted) {
    throw fail(400, 'يرجى الموافقة على تتبع الموقع أثناء ساعات العمل فقط قبل بدء اليوم', { code: 'consent_required' });
  }
  const nowIso = new Date().toISOString();
  if (consentAccepted && !rep.trackingConsentAt) rep.trackingConsentAt = nowIso;

  const shift = {
    id: `rsh-${crypto.randomUUID()}`,
    repId: rep.id,
    repName: rep.name,
    repCode: rep.code,
    date: nowIso.slice(0, 10),
    status: 'active',
    startedAt: nowIso,
    endedAt: null,
    startGeo: safeGeo,
    endGeo: null,
    consentAcceptedAt: rep.trackingConsentAt,
    clientId: clientId || null,
  };
  data.repShifts.unshift(shift);
  if (data.repShifts.length > 20000) data.repShifts.length = 20000;
  if (safeGeo) {
    rep.lastLocation = { ...safeGeo, isMock: false, shiftId: shift.id, at: nowIso };
    rep.mockLocationLocked = false;
  }
  recordAudit(data, {
    action: 'rep.shift.start',
    entity: 'repShift',
    entityId: shift.id,
    actor,
    after: { repId: rep.id, startedAt: nowIso },
  });
  return { shift };
}

/** @param {any} data @param {any} opts */
export function endRepShift(data, { repId, geo = null, clientId = null, actor = 'rep' }) {
  ensureRepSecurityState(data);
  const rep = (data.repProfiles || []).find((r) => r.id === repId && r.active !== false);
  if (!rep) throw fail(404, 'المندوبة غير موجودة');
  const active = getActiveRepShift(data, rep.id);
  if (!active) {
    if (clientId) {
      const prev = data.repShifts.find((s) => s.endClientId === clientId);
      if (prev) return { shift: prev, duplicate: true };
    }
    throw fail(400, 'لا يوجد يوم عمل مفتوح حاليًا');
  }
  const nowIso = new Date().toISOString();
  const safeGeo = normalizeGeo(geo);
  active.status = 'ended';
  active.endedAt = nowIso;
  active.endGeo = safeGeo;
  active.endClientId = clientId || null;
  active.durationMinutes = Math.max(0, Math.round((Date.parse(nowIso) - Date.parse(active.startedAt)) / 60000));
  if (safeGeo) rep.lastLocation = { ...safeGeo, isMock: false, shiftId: null, at: nowIso };
  recordAudit(data, {
    action: 'rep.shift.end',
    entity: 'repShift',
    entityId: active.id,
    actor,
    after: { repId: rep.id, durationMinutes: active.durationMinutes },
  });
  return { shift: active };
}

// ---------- Live GPS Location Pings & Mock Location Detection ----------

/** @param {any} data @param {any} opts */
export function recordRepLocationPing(
  data,
  { repId, lat, lng, accuracy = null, speed = null, isMock = false, battery = null, capturedAt = null, clientId = null }
) {
  ensureRepSecurityState(data);
  const rep = (data.repProfiles || []).find((r) => r.id === repId && r.active !== false);
  if (!rep) throw fail(404, 'المندوبة غير موجودة');
  if (clientId) {
    const dup = data.repLocations.find((l) => l.clientId === clientId);
    if (dup) return { location: dup, duplicate: true };
  }
  const safeGeo = normalizeGeo({ lat, lng, accuracy, speed, capturedAt });
  if (!safeGeo) throw fail(400, 'إحداثيات الموقع غير صالحة');

  const nowIso = safeGeo.capturedAt || new Date().toISOString();
  const batNum = Number.isFinite(Number(battery)) ? Math.max(0, Math.min(100, Math.round(Number(battery)))) : null;

  // Mock location ALWAYS triggers immediate alert & blocks sales regardless of shift state!
  if (isMock === true) {
    rep.mockLocationLocked = true;
    rep.mockLocationDetectedAt = nowIso;
    rep.lastLocation = { ...safeGeo, isMock: true, battery: batNum, at: nowIso };
    pushRiskEvent(data, {
      repId: rep.id,
      repName: rep.name,
      kind: 'mock_location',
      weight: 35,
      message: `تم اكتشاف موقع وهمي (Fake GPS) على جهاز ${rep.name}`,
      geo: safeGeo,
    });
    pushAlert(data, {
      repId: rep.id,
      repName: rep.name,
      kind: 'mock_location',
      severity: 'bad',
      message: `تنبيه عاجل: موقع وهمي (Fake GPS) على جهاز ${rep.name} — تم إيقاف البيع حتى يُغلق`,
      geo: safeGeo,
    });
    return { blocked: true, code: 'mock_location', mockLocationLocked: true };
  }

  // Privacy guard: only store background tracking pings while a work shift is active
  const activeShift = getActiveRepShift(data, rep.id);
  if (!activeShift) {
    // Still allow clearing mock lock when a genuine real GPS ping arrives
    if (rep.mockLocationLocked) {
      rep.mockLocationLocked = false;
      rep.mockLocationClearedAt = nowIso;
    }
    return { trackingPaused: true, mockLocationLocked: false };
  }

  // Check impossible speed jumps compared to previous real ping in this shift
  const prev = data.repLocations.find((l) => l.repId === rep.id && l.shiftId === activeShift.id && !l.isMock);
  if (prev) {
    const distM = haversineMeters(prev, safeGeo);
    const dtHours = Math.max(0.001, (Date.parse(nowIso) - Date.parse(prev.capturedAt)) / 3600000);
    if (distM && distM > 300 && dtHours > 0) {
      const speedKmh = distM / 1000 / dtHours;
      if (speedKmh > MAX_REALISTIC_SPEED_KMH) {
        pushRiskEvent(data, {
          repId: rep.id,
          repName: rep.name,
          kind: 'impossible_jump',
          weight: 20,
          message: `قفزة موقع غير طبيعية (${Math.round(distM / 1000)} كم بسرعة تقديرية ${Math.round(speedKmh)} كم/س)`,
          geo: safeGeo,
        });
        pushAlert(data, {
          repId: rep.id,
          repName: rep.name,
          kind: 'impossible_jump',
          severity: 'warn',
          message: `رصد قفزة موقع غير طبيعية للمندوبة ${rep.name} (${Math.round(distM)} متر)`,
          geo: safeGeo,
        });
      }
    }
  }

  const ping = {
    id: crypto.randomUUID(),
    repId: rep.id,
    repName: rep.name,
    shiftId: activeShift.id,
    date: nowIso.slice(0, 10),
    lat: safeGeo.lat,
    lng: safeGeo.lng,
    ...(safeGeo.accuracy !== undefined ? { accuracy: safeGeo.accuracy } : {}),
    ...(safeGeo.speed !== undefined ? { speed: safeGeo.speed } : {}),
    ...(batNum !== null ? { battery: batNum } : {}),
    isMock: false,
    capturedAt: nowIso,
    clientId: clientId || null,
  };
  data.repLocations.unshift(ping);
  if (data.repLocations.length > 50000) data.repLocations.length = 50000;

  rep.lastLocation = { ...safeGeo, isMock: false, battery: batNum, shiftId: activeShift.id, at: nowIso };
  if (rep.mockLocationLocked) {
    rep.mockLocationLocked = false;
    rep.mockLocationClearedAt = nowIso;
  }
  return { location: ping, mockLocationLocked: false };
}

// ---------- SOS Emergency ----------

/** @param {any} data @param {any} opts */
export function triggerRepSos(data, { repId, geo = null, note = '', clientId = null, actor = 'rep' }) {
  ensureRepSecurityState(data);
  const rep = (data.repProfiles || []).find((r) => r.id === repId && r.active !== false);
  if (!rep) throw fail(404, 'المندوبة غير موجودة');
  if (clientId) {
    const dup = data.repSosEvents.find((e) => e.clientId === clientId);
    if (dup) return { sos: dup, duplicate: true };
  }
  const safeGeo =
    normalizeGeo(geo) ||
    (rep.lastLocation
      ? { lat: rep.lastLocation.lat, lng: rep.lastLocation.lng, capturedAt: rep.lastLocation.at }
      : null);
  const nowIso = new Date().toISOString();
  const sos = {
    id: crypto.randomUUID(),
    repId: rep.id,
    repName: rep.name,
    repPhone: rep.phone || '',
    date: nowIso.slice(0, 10),
    geo: safeGeo,
    note: clean(note, 240),
    resolved: false,
    clientId: clientId || null,
    at: nowIso,
  };
  data.repSosEvents.unshift(sos);
  if (data.repSosEvents.length > 1000) data.repSosEvents.length = 1000;

  const coordTxt = safeGeo ? ` (${safeGeo.lat}, ${safeGeo.lng})` : '';
  pushAlert(data, {
    repId: rep.id,
    repName: rep.name,
    kind: 'sos',
    severity: 'bad',
    message: `طوارئ (SOS)! المندوبة ${rep.name} تطلب المساعدة فورًا${coordTxt}${sos.note ? ' — ' + sos.note : ''}`,
    refId: sos.id,
    geo: safeGeo,
  });
  recordAudit(data, {
    action: 'rep.sos.trigger',
    entity: 'repSos',
    entityId: sos.id,
    actor,
    after: { repId: rep.id, geo: safeGeo },
  });
  return { sos };
}

// ---------- Smart Risk Detection (Transparent Rule-Based Scoring) ----------

/** @param {any} data @param {string|null} repIdFilter */
export function computeRepRiskReport(data, repIdFilter = null) {
  ensureRepSecurityState(data);
  const todayIso = todayIn(resolveShopTimeZone(data));
  const profiles = (data.repProfiles || []).filter((r) => !repIdFilter || r.id === repIdFilter);

  const items = profiles.map((rep) => {
    const reasons = [];
    let score = 0;

    const repEvents = (data.repRiskEvents || []).filter(
      (e) => e.repId === rep.id && String(e.at || '').slice(0, 10) === todayIso
    );
    const mockCount = repEvents.filter((e) => e.kind === 'mock_location').length;
    const devMismatch = repEvents.filter((e) => e.kind === 'device_mismatch').length;
    const jumps = repEvents.filter((e) => e.kind === 'impossible_jump').length;
    const farSales = repEvents.filter((e) => e.kind === 'far_from_customer').length;

    if (rep.mockLocationLocked || mockCount > 0) {
      const pts = Math.min(70, Math.max(35, mockCount * 35));
      score += pts;
      reasons.push(
        `موقع وهمي (Fake GPS): ${mockCount || 1} مرة${rep.mockLocationLocked ? ' — البيع متوقف حاليًا' : ''}`
      );
    }
    if (devMismatch > 0) {
      score += Math.min(50, devMismatch * 25);
      reasons.push(`محاولات من جهاز غير معتمد: ${devMismatch}`);
    }
    if (jumps > 0) {
      score += Math.min(40, jumps * 20);
      reasons.push(`قفزات موقع غير طبيعية: ${jumps}`);
    }
    if (farSales > 0) {
      score += Math.min(30, farSales * 10);
      reasons.push(`مبيعات بعيدة عن موقع العميل المسجّل (+${FAR_FROM_CUSTOMER_METERS}م): ${farSales}`);
    }

    const openSales = (data.sales || []).filter((s) => s.repId === rep.id && !s.refunded && !s.repSettlementId);
    const salesTotal = openSales.reduce((a, s) => a + (Number(s.total) || 0), 0);
    const dmgReturns = (data.repReturns || []).filter(
      (r) => r.repId === rep.id && (r.condition === 'damaged' || r.condition === 'expired') && !r.repSettlementId
    );
    const dmgTotal = dmgReturns.reduce((a, r) => a + (Number(r.total) || 0), 0);
    if (dmgReturns.length >= 3 || (salesTotal > 0 && dmgTotal / salesTotal > 0.2)) {
      score += 15;
      reasons.push(`ارتفاع المرتجع التالف/المنتهي (${dmgReturns.length} حالات)`);
    }

    const recentShortages = (data.repSettlements || [])
      .filter((s) => s.repId === rep.id && Number(s.cashVariance) < -1)
      .slice(0, 3);
    if (recentShortages.length > 0) {
      score += Math.min(30, recentShortages.length * 15);
      reasons.push(`فروقات عجز كاش في آخر التسويات (${recentShortages.length})`);
    }

    const rejCredits = (data.repCreditRequests || []).filter(
      (c) => c.repId === rep.id && String(c.createdAt || '').slice(0, 10) === todayIso && c.status === 'rejected'
    ).length;
    if (rejCredits >= 2) {
      score += 10;
      reasons.push(`طلبات آجل مرفوضة اليوم: ${rejCredits}`);
    }

    const activeSos = (data.repSosEvents || []).some((e) => e.repId === rep.id && !e.resolved);
    const finalScore = Math.min(100, score);
    const level = finalScore >= 60 ? 'high' : finalScore >= 25 ? 'medium' : 'low';
    const levelLabel = level === 'high' ? 'خطر مرتفع' : level === 'medium' ? 'تحت المراجعة' : 'طبيعي';

    return {
      repId: rep.id,
      repCode: rep.code,
      repName: rep.name,
      score: finalScore,
      level,
      levelLabel,
      activeSos,
      mockLocationLocked: Boolean(rep.mockLocationLocked),
      reasons,
      eventsCount: repEvents.length,
    };
  });

  return items.sort((a, b) => Number(b.activeSos) - Number(a.activeSos) || b.score - a.score);
}

// ---------- APK Release Check Metadata ----------

/** @param {Record<string, string|undefined>} env */
export function getRepAppRelease(env = process.env) {
  const latestVersion = clean(env.REP_APP_LATEST_VERSION || '2.0.0', 30);
  const buildCode = Math.max(1, Number(env.REP_APP_BUILD_CODE) || 1);
  const downloadUrl = clean(env.REP_APP_DOWNLOAD_URL || '', 400);
  const releaseNotes = clean(env.REP_APP_RELEASE_NOTES || '', 300);
  return {
    latestVersion,
    buildCode,
    downloadUrl: /^https?:\/\//i.test(downloadUrl) ? downloadUrl : '',
    releaseNotes,
    minBuildCode: Math.max(1, Number(env.REP_APP_MIN_BUILD_CODE) || 1),
  };
}
