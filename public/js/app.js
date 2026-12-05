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
      throw new Error('No internet connection. Please check your network and try again.');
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
      });
    });
  },
};
