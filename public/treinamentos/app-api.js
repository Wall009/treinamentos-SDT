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
    es = new EventSource('/api/trein/events');
    es.addEventListener('change', e => (subs[e.data] || []).forEach(f => f()));
    es.onopen = () => Object.values(subs).flat().forEach(f => f()); // ao reconectar, recarrega
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Object.values(subs).flat().forEach(f => f()); });

  function collection(name) {
    return {
      doc(id) {
        id = id || rid();
        const u = `/api/trein/col/${name}/${encodeURIComponent(id)}`;
        return { id, set: d => call('PUT', u, d), update: d => call('PATCH', u, d), delete: () => call('DELETE', u) };
      },
      onSnapshot(cb, onErr) {
        const load = async () => {
          try {
            const { docs } = await call('GET', `/api/trein/col/${name}`);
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
  const getMe = () => me || (me = window.__MEP.then(m => ({ role: m.perms.trein === 'edit' ? 'admin' : 'view', nome: m.nome })));

  const api = {
    db: { collection },
    user: {
      id: async () => (await getMe()).role || 'visitante',
      canEdit: async () => (await getMe()).role === 'admin',
      me: async () => ({ name: (await getMe()).nome })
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
      upload: f => call('POST', '/api/trein/assets', f, { 'Content-Type': f.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(f.name || 'arquivo') }),
      delete: id => call('DELETE', '/api/trein/assets/' + encodeURIComponent(id))
    }
  };
  window.claude = { use: async k => { if (!(k in api)) throw err('unavailable'); return api[k]; } };

})();
