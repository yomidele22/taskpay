// Shared helpers used by every TaskPay page.
const TP = {
  // A random ID saved in this browser. The server uses it for "one account per device".
  deviceId() {
    const KEY = 'tp_device';
    let id = null;
    try { id = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = (self.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem(KEY, id); } catch (e) { /* storage blocked */ }
    }
    return id;
  },

  // Calls our API. Throws an Error with a friendly message if it fails.
  async api(path, body) {
    const opts = { credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.method = 'POST';
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try { res = await fetch(path, opts); } catch (e) {
      throw new Error('No internet connection. Check your network and try again.');
    }
    let data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      const err = new Error(data.error || `Something went wrong (error ${res.status}). Please try again.`);
      err.status = res.status;
      throw err;
    }
    return data;
  },

  // Returns the logged-in user, or null.
  async me() {
    try { return await TP.api('/api/me'); } catch (e) { return null; }
  },

  show(el, text, kind = 'error') {
    el.className = `msg ${kind}`;
    el.textContent = text || '';
    if (text && kind === 'error') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  },

  busy(button, isBusy, busyText = 'Please wait…') {
    if (isBusy) { button.dataset.label = button.textContent; button.textContent = busyText; }
    else if (button.dataset.label) { button.textContent = button.dataset.label; }
    button.disabled = isBusy;
  },

  param(name) { return new URLSearchParams(location.search).get(name); },

  // Show/hide password buttons: <div class="pw"><input …><button type="button">Show</button></div>
  wirePasswordToggles() {
    document.querySelectorAll('.pw button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = btn.previousElementSibling;
        const hidden = input.type === 'password';
        input.type = hidden ? 'text' : 'password';
        btn.textContent = hidden ? 'Hide' : 'Show';
        btn.setAttribute('aria-pressed', String(hidden));
      });
    });
  },

  // Line icons (stroke = currentColor).
  icon(name) {
    const paths = {
      home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5h4v5"/>',
      earn: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
      withdraw: '<path d="M3 10 12 5l9 5"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 20h18"/>',
      admin: '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
      survey: '<path d="M9 4h6v3H9z"/><path d="M7 5H5v16h14V5h-2"/><path d="m8.5 13 2 2 4-4"/>',
      phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>',
      chevron: '<path d="m9 6 6 6-6 6"/>',
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
  },

  // Top bar + bottom tabs for logged-in pages. Admin tab only for admins.
  shell(active, me, opts = {}) {
    const top = document.createElement('header');
    top.className = opts.wide ? 'appbar wide-bar' : 'appbar';
    top.innerHTML = '<a class="brand" href="/dashboard.html"><span class="brand-mark" aria-hidden="true"></span>TaskPay</a><button class="quiet" type="button">Log out</button>';
    top.querySelector('button').addEventListener('click', async () => {
      try { await TP.api('/api/auth/logout', {}); } catch (e) { /* ignore */ }
      location.replace('/login.html');
    });
    document.body.prepend(top);

    const tabs = [['home', 'Home', '/dashboard.html'], ['earn', 'Earn', '/earn.html'], ['withdraw', 'Withdraw', '/withdraw.html']];
    if (me && me.isAdmin) tabs.push(['admin', 'Admin', '/admin.html']);
    const nav = document.createElement('nav');
    nav.className = 'tabbar';
    nav.setAttribute('aria-label', 'Main');
    nav.innerHTML = `<ul>${tabs.map(([key, label, href]) =>
      `<li><a href="${href}"${key === active ? ' aria-current="page"' : ''}>${TP.icon(key)}<span>${label}</span></a></li>`).join('')}</ul>`;
    document.body.appendChild(nav);
  },
};
