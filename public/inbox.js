(() => {
  const $ = (s) => document.querySelector(s);
  const H = window.safeHtml;
  const R = window.rawHtml;
  const setHtml = window.DK_SAFE.setHtml;
  let conversations = new Map(); let selected = '';
  async function api(url, options = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...options, headers: { ...(options.body ? {'content-type':'application/json'} : {}), ...(options.headers || {}) } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  }
  function showLogin() { $('#login').hidden = false; $('#app').hidden = true; }
  function showApp() { $('#login').hidden = true; $('#app').hidden = false; }
  function groupMessages(messages) {
    conversations = new Map();
    for (const m of messages) {
      const phone = m.direction === 'outbound' ? m.to : m.from;
      if (!phone) continue;
      if (!conversations.has(phone)) conversations.set(phone, []);
      conversations.get(phone).push(m);
    }
  }
  function render() {
    const keys = [...conversations.keys()];
    if (!selected || !conversations.has(selected)) selected = keys[0] || '';
    setHtml(
      $('#contacts'),
      keys.length
        ? H`${keys.map((phone) => H`<button type="button" data-phone="${phone}" class="${phone === selected ? 'active' : ''}">${phone} · ${conversations.get(phone).length}</button>`)}`
        : R('<span class="muted">لا توجد رسائل بعد.</span>')
    );
    $('#contacts').querySelectorAll('button').forEach(b => b.onclick = () => { selected = b.dataset.phone; render(); });
    $('#phone').textContent = selected;
    $('#conversation').textContent = selected ? 'محادثة العميل' : 'اختر محادثة';
    const list = selected ? conversations.get(selected) : [];
    setHtml(
      $('#messages'),
      H`${list.map((m) => H`<div class="msg ${m.direction === 'outbound' ? 'out' : ''}">${m.text || `[${m.type || 'رسالة'}]`}<div class="small muted">${m.direction === 'outbound' ? 'دكان' : (m.contactName || 'العميل')} · ${m.status || 'وصلت'}</div></div>`)}`
    );
    $('#messages').scrollTop = $('#messages').scrollHeight;
  }
  async function load() {
    try {
      const result = await api('/api/whatsapp/messages');
      groupMessages(result.messages || []); render();
      $('#status').textContent = result.configured ? `الربط مضبوط · ${result.messages.length} رسالة` : 'الواجهة جاهزة — أكمل إعداد أسرار Meta على الخادم';
    } catch (e) { if (/Not signed in|HTTP 401/.test(e.message)) showLogin(); else $('#status').textContent = e.message; }
  }
  $('#loginForm').onsubmit = async e => { e.preventDefault(); $('#loginError').textContent = ''; try { await api('/api/login', { method:'POST', body: JSON.stringify({ username: ($('#username')?.value || '').trim(), password: $('#password').value }) }); showApp(); await load(); } catch (err) { $('#loginError').textContent = err.message; } };
  $('#refresh').onclick = load;
  $('#sendForm').onsubmit = async e => {
    e.preventDefault(); $('#sendError').textContent = '';
    if (!selected) { $('#sendError').textContent = 'اختر محادثة أولاً.'; return; }
    const text = $('#reply').value.trim(); if (!text) return;
    try { await api('/api/whatsapp/send', { method:'POST', body: JSON.stringify({ to:selected, text }) }); $('#reply').value = ''; await load(); }
    catch (err) { $('#sendError').textContent = err.message; }
  };
  api('/api/session').then(s => s.authed ? (showApp(), load()) : showLogin()).catch(showLogin);
})();
