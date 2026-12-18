/* Ponte entre o app e o servidor próprio (substitui o ambiente do Claude).
   Oferece claude.use('db' | 'user' | 'assets' | 'downloads') com a mesma interface usada pelo index.html. */
(function () {
  'use strict';
  const api = async (url, opt = {}) => {
    const r = await fetch(url, { credentials: 'same-origin', ...opt });
    let body = null; try { body = await r.json(); } catch (e) {}
    if (!r.ok) { const e = new Error(body?.error || r.statusText); e.status = r.status; e.code = r.status === 403 ? 'permission_denied' : r.status === 401 ? 'unauthenticated' : r.status === 404 ? 'not_found' : 'internal'; throw e; }
    return body;
  };
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- sessão (vem do portal: login único) ---------- */
  let ME = null;
  const ready = (async () => {
    const m = await window.__MEP;
    ME = { role: m.perms.ext === 'edit' ? 'admin' : 'view', name: m.nome, anon: false, id: m.id };
    return ME;
  })();

  /* ---------- banco ---------- */
  const listeners = {}; // coll -> Set(fn)
  async function fetchColl(coll) { const rows = await api('/api/ext/c/' + coll); return rows; }
  async function emit(coll) {
    const L = listeners[coll]; if (!L || !L.size) return;
    try {
      const rows = await fetchColl(coll);
      const snap = { metadata: { fromCache: false }, docs: rows.map(r => ({ id: r.id, data: () => r.data })), size: rows.length, empty: !rows.length };
      L.forEach(o => o.next(snap));
    } catch (e) { L.forEach(o => o.err && o.err(e)); }
  }
  let es = null;
  function events() {
    if (es) return;
    es = new EventSource('/api/ext/events');
    es.onmessage = m => { try { emit(JSON.parse(m.data).coll); } catch (e) {} };
    es.onopen = () => Object.keys(listeners).forEach(emit); // ao reconectar, recarrega tudo
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Object.keys(listeners).forEach(emit); });

  const J = { 'Content-Type': 'application/json' };
  function docRef(coll, id) {
    const u = '/api/ext/c/' + coll + '/' + encodeURIComponent(id);
    return {
      id,
      set: async d => { await api(u, { method: 'PUT', headers: J, body: JSON.stringify(d) }); emit(coll); },
      update: async d => { await api(u, { method: 'PATCH', headers: J, body: JSON.stringify(d) }); emit(coll); },
      delete: async () => { await api(u, { method: 'DELETE' }); emit(coll); },
      get: async () => { try { const r = await api(u); return { exists: true, id, data: () => r.data }; } catch (e) { if (e.status === 404) return { exists: false, id, data: () => undefined }; throw e; } }
    };
  }
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), b => b.toString(16).padStart(2, '0')).join('');
  const db = {
    collection: coll => ({
      doc: id => docRef(coll, id || rid()),
      onSnapshot: (next, err) => {
        (listeners[coll] = listeners[coll] || new Set());
        const o = { next, err }; listeners[coll].add(o);
        events(); emit(coll);
        return () => listeners[coll].delete(o);
      }
    }),
    doc: p => { const [c, i] = p.split('/'); return Object.assign(docRef(c, i), { onSnapshot: () => () => {} }); }
  };

  const user = {
    id: async () => (await ready, ME.anon ? null : 'u:' + ME.name),
    canEdit: async () => (await ready, ME.role === 'admin'),
    me: async () => (await ready, { name: ME.anon ? '' : ME.name }),
    profiles: async ids => Object.fromEntries(ids.map(i => [i, { name: String(i).startsWith('u:') ? i.slice(2) : '' }]))
  };

  const assets = {
    upload: async file => {
      const r = await fetch('/api/ext/upload', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch (e) {} throw new Error(m || 'falha no envio'); }
      return r.json();
    }
  };

  const downloads = {
    save: async ({ filename, data }) => {
      const blob = data instanceof Blob ? data : new Blob([data], { type: /\.csv$/i.test(filename) ? 'text/csv;charset=utf-8' : 'application/octet-stream' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
  };

  const caps = { db, user, assets, downloads };
  window.claude = { use: async name => { await ready; if (!caps[name]) throw new Error('indisponível'); return caps[name]; } };
})();
