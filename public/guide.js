(function () {
  'use strict';
  const printBtn = document.getElementById('printGuideBtn');
  if (printBtn) printBtn.addEventListener('click', () => window.print());

  async function copyText(val) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch { /* fallback below */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  // Check session first so anonymous visitors never trigger a 401 console error.
  fetch('/api/session', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => (s && s.authed ? fetch('/api/system/network', { credentials: 'same-origin' }) : null))
    .then((r) => (r && r.ok ? r.json() : null))
    .then((info) => {
      if (!info || !info.joinUrl) return;
      const card = document.getElementById('liveLanCard');
      const urlEl = document.getElementById('liveLanUrl');
      const copyBtn = document.getElementById('copyLiveLanBtn');
      const msgEl = document.getElementById('copyLiveLanMsg');
      if (!card || !urlEl) return;
      urlEl.textContent = info.joinUrl;
      card.hidden = false;
      if (copyBtn) {
        copyBtn.addEventListener('click', async () => {
          const ok = await copyText(info.joinUrl);
          if (msgEl) msgEl.textContent = ok ? 'تم نسخ الرابط ✓' : 'انسخ الرابط يدويًا';
        });
      }
    })
    .catch(() => {});
})();
