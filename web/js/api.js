/* REST API client & toast helper */
window.EvalAPI = (() => {
  let token = '';

  function setToken(t) { token = t || ''; }
  function getToken() { return token; }

  function toast(msg, type = 'ok') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => { el.remove(); }, 4200);
  }

  async function request(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (token) headers['X-Eval-Token'] = token;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.json);
      delete opts.json;
    }
    const resp = await fetch(path, { ...opts, headers });
    let data = null;
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      data = await resp.json();
    } else {
      data = await resp.text();
    }
    if (!resp.ok) {
      const msg = (data && data.detail) ? (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)) : `请求失败 (${resp.status})`;
      toast(msg, resp.status === 403 ? 'warn' : 'err');
      throw new Error(msg);
    }
    return data;
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return { setToken, getToken, toast, request, esc };
})();
