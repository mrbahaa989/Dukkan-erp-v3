// Transactional email adapter (Resend / Postmark) with strict HTML escaping for Arabic RTL messages.
// Secrets stay strictly server-side; returns a clean unconfigured result when no provider is set.

/** @param {NodeJS.ProcessEnv} [env] */
export function getEmailConfig(env = process.env) {
  const from = String(env.EMAIL_FROM || '').trim();
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const postmarkToken = String(env.POSTMARK_SERVER_TOKEN || '').trim();
  if (resendKey && from) {
    return { provider: 'resend', configured: true, from, missing: [] };
  }
  if (postmarkToken && from) {
    return { provider: 'postmark', configured: true, from, missing: [] };
  }
  const missing = [];
  if (!from) missing.push('EMAIL_FROM');
  if (!resendKey && !postmarkToken) missing.push('RESEND_API_KEY | POSTMARK_SERVER_TOKEN');
  return { provider: 'none', configured: false, from, missing };
}

/** @param {NodeJS.ProcessEnv} [env] */
export function isEmailConfigured(env = process.env) {
  return getEmailConfig(env).configured;
}

/** @param {unknown} value */
export function escapeEmailHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** @param {string | undefined | null} raw */
function safeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/**
 * Render an Arabic RTL HTML email safely escaping all dynamic fields.
 * @param {{
 *   title: string,
 *   bodyLines: string[],
 *   ctaLabel?: string,
 *   ctaUrl?: string,
 *   brandName?: string,
 *   footerNote?: string,
 * }} opts
 */
export function buildTransactionalEmailHtml(opts) {
  const brand = escapeEmailHtml(opts.brandName || 'Dukkan ERP');
  const title = escapeEmailHtml(opts.title);
  const lines = (opts.bodyLines || [])
    .map((line) => `<p style="margin:0 0 12px;color:#1e293b;line-height:1.7;">${escapeEmailHtml(line)}</p>`)
    .join('');
  const ctaUrl = safeHttpUrl(opts.ctaUrl);
  const cta =
    ctaUrl && opts.ctaLabel
      ? `<p style="margin:20px 0;"><a href="${escapeEmailHtml(ctaUrl)}" style="display:inline-block;background:#059669;color:#ffffff;padding:10px 22px;border-radius:8px;text-decoration:none;font-weight:700;">${escapeEmailHtml(opts.ctaLabel)}</a></p>`
      : '';
  const footer = escapeEmailHtml(opts.footerNote || 'هذه رسالة آلية من نظام Dukkan ERP.');

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;padding:24px;background:#f8fafc;font-family:'IBM Plex Sans Arabic','Segoe UI',Tahoma,sans-serif;direction:rtl;text-align:right;"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;"><div style="font-weight:800;font-size:18px;color:#059669;margin-bottom:16px;">${brand}</div><h1 style="margin:0 0 16px;font-size:20px;color:#0f172a;">${title}</h1>${lines}${cta}<hr style="border:0;border-top:1px solid #e2e8f0;margin:24px 0 12px;"><p style="margin:0;font-size:12px;color:#64748b;">${footer}</p></div></body></html>`;
}

/**
 * Send a transactional email using Resend or Postmark over HTTPS.
 * @param {{
 *   to: string,
 *   subject: string,
 *   html: string,
 *   text?: string,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 * }} input
 */
export async function sendTransactionalEmail(input) {
  const env = input.env || process.env;
  const cfg = getEmailConfig(env);
  if (!cfg.configured) {
    return { ok: false, code: 'unconfigured', missing: cfg.missing };
  }
  const to = String(input.to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { ok: false, code: 'invalid_recipient' };
  }
  const doFetch = input.fetchImpl || fetch;
  if (cfg.provider === 'resend') {
    const res = await doFetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${String(env.RESEND_API_KEY || '').trim()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [to],
        subject: String(input.subject || '').slice(0, 200),
        html: input.html,
        text: input.text || undefined,
      }),
    });
    return { ok: res.ok, provider: 'resend', status: res.status };
  }
  const res = await doFetch('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: {
      'x-postmark-server-token': String(env.POSTMARK_SERVER_TOKEN || '').trim(),
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      From: cfg.from,
      To: to,
      Subject: String(input.subject || '').slice(0, 200),
      HtmlBody: input.html,
      TextBody: input.text || undefined,
    }),
  });
  return { ok: res.ok, provider: 'postmark', status: res.status };
}
