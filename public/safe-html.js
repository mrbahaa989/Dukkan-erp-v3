// Safe HTML tagged template & URL/color sanitizers for Dukkan ERP frontend (zero dependencies).
// Usage:
//   const node = html`<div class="card"><b>${userInput}</b> ${raw(trustedSvg)}</div>`;
//   el.innerHTML = node.toString();
//   setHtml(el, html`...`);
(function (root) {
  'use strict';

  const ESC_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  const RAW_BRAND = Symbol.for('dukkan.safeHtml.raw');

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, function (c) {
      return ESC_MAP[c];
    });
  }

  function safeUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '#';
    if (raw.startsWith('//')) return '#';
    // Relative paths, hashes, and safe query links
    if (raw.startsWith('#') || raw.startsWith('/') || raw.startsWith('?')) {
      return raw;
    }
    try {
      const parsed = new URL(raw, 'https://dukkan.local');
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
        return raw;
      }
      return '#';
    } catch {
      return '#';
    }
  }

  function safeColor(value, fallback) {
    const fb = fallback || '#059669';
    const raw = String(value ?? '').trim();
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw)) return raw;
    return fb;
  }

  function raw(markup) {
    const obj = {
      [RAW_BRAND]: true,
      value: String(markup ?? ''),
      toString: function () {
        return this.value;
      },
    };
    return obj;
  }

  function isRaw(value) {
    return Boolean(value && typeof value === 'object' && value[RAW_BRAND] === true);
  }

  function formatPart(value) {
    if (value === null || value === undefined || value === false) return '';
    if (isRaw(value)) return value.value;
    if (Array.isArray(value)) return value.map(formatPart).join('');
    return esc(value);
  }

  function html(strings) {
    let out = '';
    for (let i = 0; i < strings.length; i++) {
      out += strings[i];
      if (i + 1 < arguments.length) {
        out += formatPart(arguments[i + 1]);
      }
    }
    return raw(out);
  }

  function setHtml(el, content) {
    if (!el) return;
    el.innerHTML = isRaw(content) ? content.value : esc(content);
  }

  const api = { esc, safeUrl, safeColor, raw, isRaw, html, setHtml };
  root.DK_SAFE = api;
  root.safeHtml = html;
  root.rawHtml = raw;
  root.safeUrl = safeUrl;
  root.safeColor = safeColor;
})(typeof window !== 'undefined' ? window : globalThis);
