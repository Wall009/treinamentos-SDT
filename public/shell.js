/* Casca comum dos módulos: confere o login, a permissão e desenha a barra de módulos.
   Uso: <script src="/shell.js" data-mod="ext|trein|ocor"></script> (sem data-mod = portal). */
(function () {
  'use strict';
  const MOD = document.currentScript && document.currentScript.dataset.mod || '';
  const PORTAL = !MOD;
  const MODS = [
    ['ext', 'Extintores', '/extintores/', '<path d="M9 3h5l1 3h-7zM8 6h8v3H8zM10 9v1M7 21V12a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3v9z"/>'],
    ['trein', 'Treinamentos', '/treinamentos/', '<path d="M3 9l9-5 9 5-9 5zM7 11.5V16c0 1.2 2.2 3 5 3s5-1.8 5-3v-4.5"/>'],
    ['ocor', 'Ocorrências', '/ocorrencias/', '<path d="M12 4l9 16H3zM12 10v4M12 17v.01"/>']
  ];
  const ICON_HOME = '<path d="M4 11l8-7 8 7M6 10v10h12V10"/>';
  const svg = d => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const never = () => new Promise(() => {});

  const css = document.createElement('style');
  css.textContent = `
:root{--aa-h:38px}
.aa-bar{position:sticky;top:0;z-index:30;height:var(--aa-h);box-sizing:border-box;background:#2f5133;color:#fff;display:flex;align-items:center;gap:4px;padding:0 max(4vw,10px);font:500 13px/1 Inter,system-ui,sans-serif}
.aa-bar a{color:#fff;text-decoration:none;padding:7px 12px;border-radius:999px;opacity:.85;white-space:nowrap}
.aa-bar a.on{background:rgba(255,255,255,.22);opacity:1}
.aa-bar a:hover{opacity:1}
.aa-bar .aa-links{display:flex;gap:4px;align-items:center}
.aa-bar .aa-sp{flex:1}
.aa-bar .aa-who{opacity:.85;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46vw}
.aa-bar button{font:inherit;color:#fff;background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:6px 12px;cursor:pointer;margin-left:8px}
.aa-bot{display:none}
body.aa-mod .top{top:var(--aa-h)!important}
@media(max-width:720px){
 .aa-bar .aa-links{display:none}
 .aa-bar{justify-content:space-between}
 .aa-bot{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;position:fixed;left:0;right:0;bottom:0;z-index:40;background:#fff;color:#5d6b61;border-top:1px solid #dde3de;padding:6px 0 calc(6px + env(safe-area-inset-bottom));font:500 11px/1.2 Inter,system-ui,sans-serif}
 .aa-bot a{display:flex;flex-direction:column;align-items:center;gap:2px;color:#5d6b61;text-decoration:none;padding:4px 0}
 .aa-bot a.on{color:#416B44}
 body{padding-bottom:calc(64px + env(safe-area-inset-bottom))!important}
 #toast{bottom:84px!important}
}
@media(prefers-color-scheme:dark){.aa-bot{background:#18201b;border-color:#2a352e}.aa-bot a{color:#9aa89f}.aa-bot a.on{color:#8fcf94}}`;
  document.head.appendChild(css);

  const redirectLogin = () => { location.replace('/?next=' + encodeURIComponent(location.pathname + location.hash)); return never(); };

  window.__MEP = fetch('/api/me', { credentials: 'same-origin' }).then(r => {
    if (r.status === 401) return PORTAL ? null : redirectLogin();
    return r.json();
  }).then(me => {
    if (!me) return null;
    if (MOD && me.perms[MOD] === 'none') { location.replace('/'); return never(); }
    window.__ME = me;
    return me;
  });

  window.aaLogout = async () => { try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) { } location.href = '/'; };

  window.__MEP.then(me => {
    if (!me) return;
    const build = () => {
      if (document.querySelector('.aa-bar')) return;
      const vis = MODS.filter(m => me.perms[m[0]] !== 'none');
      const nivel = MOD ? (me.perms[MOD] === 'edit' ? 'Editor' : 'Somente visualização') : (me.papel === 'admin' ? 'Administrador' : '');
      const bar = document.createElement('div');
      bar.className = 'aa-bar';
      bar.innerHTML = `<span class="aa-links"><a href="/" class="${MOD ? '' : 'on'}">Início</a>${vis.map(m => `<a href="${m[2]}" class="${m[0] === MOD ? 'on' : ''}">${m[1]}</a>`).join('')}</span>
        <span class="aa-sp"></span><span class="aa-who">${esc(me.nome)}${nivel ? ' · ' + esc(nivel) : ''}</span><button type="button" id="aaSair">Sair</button>`;
      document.body.prepend(bar);
      bar.querySelector('#aaSair').onclick = window.aaLogout;
      if (MOD) document.body.classList.add('aa-mod');
      const bot = document.createElement('nav');
      bot.className = 'aa-bot'; bot.setAttribute('aria-label', 'Módulos');
      bot.innerHTML = `<a href="/" class="${MOD ? '' : 'on'}">${svg(ICON_HOME)}Início</a>` + vis.map(m => `<a href="${m[2]}" class="${m[0] === MOD ? 'on' : ''}">${svg(m[3])}${m[1]}</a>`).join('');
      document.body.appendChild(bot);
      const who = document.getElementById('who'); if (who) who.style.display = 'none';
    };
    if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
  });

  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { }));
})();
