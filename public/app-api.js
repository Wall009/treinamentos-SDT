// Liga o app ao servidor próprio (substitui o banco do claude.ai).
(function () {
  'use strict';
  const err = (code, message) => Object.assign(new Error(message || code), { code });
  async function call(method, url, data, headers) {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: data instanceof Blob ? headers : { 'Content-Type': 'application/json' }, body: data == null ? undefined : data instanceof Blob ? data : JSON.stringify(data) });
    if (r.status === 401 || r.status === 403) throw err('permission_denied');
    if (r.status === 413) throw err('quota_exceeded', 'Arquivo acima de 32 MB.');
    if (r.status === 415) throw err('unsupported_type', 'Envie PDF ou imagem.');
    if (!r.ok) throw err('unavailable');
    return r.json();
  }
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

  // ---- tempo real ----
  const subs = {};
  let es;
  function stream() {
    if (es) return;
    es = new EventSource('/api/events');
    es.addEventListener('change', e => (subs[e.data] || []).forEach(f => f()));
    es.onopen = () => Object.values(subs).flat().forEach(f => f()); // ao reconectar, recarrega
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Object.values(subs).flat().forEach(f => f()); });

  function collection(name) {
    return {
      doc(id) {
        id = id || rid();
        const u = `/api/col/${name}/${encodeURIComponent(id)}`;
        return { id, set: d => call('PUT', u, d), update: d => call('PATCH', u, d), delete: () => call('DELETE', u) };
      },
      onSnapshot(cb, onErr) {
        const load = async () => {
          try {
            const { docs } = await call('GET', `/api/col/${name}`);
            cb({ docs: Object.entries(docs).map(([id, d]) => ({ id, data: () => d })), metadata: { fromCache: false } });
          } catch (e) { onErr && onErr(e); }
        };
        (subs[name] = subs[name] || []).push(load);
        stream(); load();
        return () => { subs[name] = subs[name].filter(f => f !== load); };
      }
    };
  }

  let me = null;
  const getMe = () => me || (me = fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()));

  const api = {
    db: { collection },
    user: {
      id: async () => (await getMe()).role || 'visitante',
      canEdit: async () => (await getMe()).role === 'admin',
      me: async () => ({ name: (await getMe()).role === 'admin' ? 'SESMT' : '' })
    },
    downloads: {
      save: async ({ filename, data }) => {
        const b = data instanceof Blob ? data : new Blob([data], { type: 'text/csv;charset=utf-8' });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: filename });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }
    },
    assets: {
      upload: f => call('POST', '/api/assets', f, { 'Content-Type': f.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(f.name || 'arquivo') }),
      delete: id => call('DELETE', '/api/assets/' + encodeURIComponent(id))
    }
  };
  window.claude = { use: async k => { if (!(k in api)) throw err('unavailable'); return api[k]; } };

  // ---- botão Entrar / Sair ----
  function loginBox(force) {
    const o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px';
    o.innerHTML = `<form style="background:#fff;border-radius:14px;padding:22px;width:100%;max-width:340px;font-family:Inter,system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.25)">
      <img src="/logo.png" alt="" style="height:44px;display:block;margin-bottom:12px">
      <h3 style="margin:0 0 6px;font-size:18px">Entrar</h3>
      <p style="margin:0 0 12px;font-size:13px;color:#555">${force ? 'Digite a senha de acesso.' : 'Senha do SESMT para registrar e alterar.'}</p>
      <input type="password" name="s" autocomplete="current-password" required style="width:100%;box-sizing:border-box;padding:11px;border:1px solid #ccc;border-radius:8px;font-size:16px">
      <p class="e" style="color:#c62828;font-size:13px;min-height:18px;margin:6px 0"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end">${force ? '' : '<button type="button" class="x" style="padding:10px 14px;border-radius:8px;border:1px solid #ccc;background:#fff">Cancelar</button>'}
      <button style="padding:10px 16px;border-radius:8px;border:0;background:#1f6b3a;color:#fff;font-weight:600">Entrar</button></div></form>`;
    document.body.appendChild(o);
    const f = o.querySelector('form'); f.s.focus();
    o.querySelector('.x')?.addEventListener('click', () => o.remove());
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senha: f.s.value }) });
      if (r.ok) location.reload(); else f.querySelector('.e').textContent = (await r.json().catch(() => ({}))).error || 'Senha incorreta.';
    });
  }
  window.addEventListener('DOMContentLoaded', async () => {
    const m = await getMe();
    if (m.needLogin) return loginBox(true);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = m.role === 'admin' ? 'Sair' : 'Entrar (SESMT)';
    b.style.cssText = 'margin-left:8px;padding:6px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.6);background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer';
    b.onclick = async () => { if (m.role === 'admin' || m.role === 'view') { await fetch('/api/logout', { method: 'POST' }); location.reload(); } else loginBox(false); };
    const who = document.getElementById('who');
    (who ? who.parentNode : document.body).insertBefore(b, who ? who.nextSibling : null);
  });

  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
})();
