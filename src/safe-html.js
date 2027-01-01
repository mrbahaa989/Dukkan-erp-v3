// Server- and test-compatible safe HTML tagged template & URL/color sanitizers.
// Mirrors /public/safe-html.js so unit tests and SSR/receipt templates share the exact rules.
const ESC_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const RAW_BRAND = Symbol.for('dukkan.safeHtml.raw');

/** @param {unknown} value */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
}

/** @param {unknown} value */
export function safeUrl(value) {
  const str = String(value ?? '').trim();
  if (!str) return '#';
  if (str.startsWith('//')) return '#';
  if (str.startsWith('#') || str.startsWith('/') || str.startsWith('?')) {
    return str;
  }
  try {
    const parsed = new URL(str, 'https://dukkan.local');
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:' ||
      parsed.protocol === 'tel:'
    ) {
      return str;
    }
    return '#';
  } catch {
    return '#';
  }
}

/**
 * @param {unknown} value
 * @param {string} [fallback]
 */
export function safeColor(value, fallback = '#059669') {
  const str = String(value ?? '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(str)) return str;
  return fallback;
}

/** @param {unknown} markup */
export function raw(markup) {
  const value = String(markup ?? '');
  return {
    [RAW_BRAND]: true,
    value,
    toString() {
      return value;
    },
  };
}

/** @param {unknown} value */
export function isRaw(value) {
  return Boolean(value && typeof value === 'object' && /** @type {any} */ (value)[RAW_BRAND] === true);
}

/** @param {unknown} value */
function formatPart(value) {
  if (value === null || value === undefined || value === false) return '';
  if (isRaw(value)) return /** @type {{ value: string }} */ (value).value;
  if (Array.isArray(value)) return value.map(formatPart).join('');
  return esc(value);
}

/**
 * Tagged template literal that escapes all interpolated values by default.
 * @param {TemplateStringsArray} strings
 * @param {...unknown} values
 */
export function html(strings, ...values) {
  let out = '';
  for (let i = 0; i < strings.length; i++) {
    out += strings[i];
    if (i < values.length) out += formatPart(values[i]);
  }
  return raw(out);
}
