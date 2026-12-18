// Controle de Treinamentos — servidor próprio (Node.js, sem dependências externas)
// Guarda os dados em /data (monte um volume no EasyPanel nesse caminho).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || '/data';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';      // senha do SESMT (pode editar)
const VIEW_PASSWORD = process.env.VIEW_PASSWORD || '';        // opcional: senha só para ver. Vazio = qualquer um com o link vê
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('tr:' + ADMIN_PASSWORD).digest('hex');
const COLS = ['turmas', 'colaboradores', 'externos', 'pdi'];
const MAX_UP = 32 * 1024 * 1024;
const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif'];
const PUB = path.join(__dirname, 'public');
const SEED = path.join(__dirname, 'seed');
const DBDIR = path.join(DATA, 'db');
const UPDIR = path.join(DATA, 'uploads');

if (!ADMIN_PASSWORD) console.warn('ATENÇÃO: defina a variável ADMIN_PASSWORD. Sem ela ninguém consegue editar.');
fs.mkdirSync(DBDIR, { recursive: true });
fs.mkdirSync(UPDIR, { recursive: true });

// ---------- banco (um arquivo JSON por coleção) ----------
const db = {};
for (const c of COLS) {
  const f = path.join(DBDIR, c + '.json');
  if (!fs.existsSync(f)) {
    const s = path.join(SEED, c + '.json');
    fs.writeFileSync(f, fs.existsSync(s) ? fs.readFileSync(s) : '{}');
    console.log('Coleção criada a partir dos dados iniciais:', c);
  }
  db[c] = JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
}
const timers = {};
function persist(c) {
  clearTimeout(timers[c]);
  timers[c] = setTimeout(() => {
    const f = path.join(DBDIR, c + '.json'), tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db[c]));
    fs.renameSync(tmp, f);
  }, 150);
}
function flushAll() { for (const c of COLS) { clearTimeout(timers[c]); fs.writeFileSync(path.join(DBDIR, c + '.json'), JSON.stringify(db[c])); } }
process.on('SIGTERM', () => { flushAll(); process.exit(0); });
process.on('SIGINT', () => { flushAll(); process.exit(0); });

// ---------- sessão ----------
const sign = v => v + '.' + crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function role(req) {
  const m = /(?:^|;\s*)sess=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const raw = decodeURIComponent(m[1]), i = raw.lastIndexOf('.');
  const v = raw.slice(0, i);
  const a = Buffer.from(sign(v)), b = Buffer.from(raw);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const [r, exp] = v.split(':');
  return +exp > Date.now() ? r : null;
}
const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
const canRead = r => !VIEW_PASSWORD || r === 'admin' || r === 'view';
const tries = new Map(); // limite simples de tentativas de senha por IP

// ---------- tempo real (Server-Sent Events) ----------
const clients = new Set();
function broadcast(c) { for (const res of clients) res.write(`event: change\ndata: ${c}\n\n`); }
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

// ---------- utilidades ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function body(req, limit) {
  return new Promise((ok, fail) => {
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > limit) { fail(Object.assign(new Error('grande'), { code: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', fail);
  });
}
const json = async req => { const b = await body(req, 5 * 1024 * 1024); return b.length ? JSON.parse(b.toString('utf8')) : {}; };
const okId = s => /^[A-Za-z0-9_-]{1,120}$/.test(s);

// ---------- rotas ----------
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const p = decodeURIComponent(u.pathname);
    const r = role(req);

    if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');

    if (p === '/api/me') return send(res, 200, { role: r, canRead: canRead(r), needLogin: !canRead(r), viewPassword: !!VIEW_PASSWORD });

    if (p === '/api/login' && req.method === 'POST') {
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const t = tries.get(ip) || { n: 0, at: Date.now() };
      if (Date.now() - t.at > 15 * 60000) { t.n = 0; t.at = Date.now(); }
      if (t.n >= 10) return send(res, 429, { error: 'Muitas tentativas. Aguarde 15 minutos.' });
      const { senha } = await json(req);
      let nr = null;
      if (ADMIN_PASSWORD && senha && same(senha, ADMIN_PASSWORD)) nr = 'admin';
      else if (VIEW_PASSWORD && senha && same(senha, VIEW_PASSWORD)) nr = 'view';
      if (!nr) { t.n++; tries.set(ip, t); return send(res, 401, { error: 'Senha incorreta.' }); }
      tries.delete(ip);
      const exp = Date.now() + 30 * 86400000;
      const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
      return send(res, 200, { role: nr }, undefined, { 'Set-Cookie': `sess=${encodeURIComponent(sign(nr + ':' + exp))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure}` });
    }
    if (p === '/api/logout' && req.method === 'POST') return send(res, 200, {}, undefined, { 'Set-Cookie': 'sess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });

    if (p === '/api/events') {
      if (!canRead(r)) return send(res, 401, { error: 'login' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n');
      clients.add(res); req.on('close', () => clients.delete(res));
      return;
    }

    let m = /^\/api\/col\/([a-z]+)(?:\/([^/]+))?$/.exec(p);
    if (m) {
      const [, c, id] = m;
      if (!COLS.includes(c) || (id && !okId(id))) return send(res, 404, { error: 'não encontrado' });
      if (req.method === 'GET' && !id) { if (!canRead(r)) return send(res, 401, { error: 'login' }); return send(res, 200, { docs: db[c] }); }
      if (r !== 'admin') return send(res, 403, { error: 'Somente o SESMT pode alterar os dados.' });
      if (req.method === 'PUT' && id) { db[c][id] = await json(req); }
      else if (req.method === 'PATCH' && id) { if (!db[c][id]) return send(res, 404, { error: 'não encontrado' }); Object.assign(db[c][id], await json(req)); }
      else if (req.method === 'DELETE' && id) { delete db[c][id]; }
      else return send(res, 405, { error: 'método' });
      persist(c); broadcast(c);
      return send(res, 200, { ok: true });
    }

    if (p === '/api/assets' && req.method === 'POST') {
      if (r !== 'admin') return send(res, 403, { error: 'Somente o SESMT pode anexar.' });
      const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!TYPES.includes(type)) return send(res, 415, { error: 'Envie PDF ou imagem.' });
      const buf = await body(req, MAX_UP);
      const id = crypto.randomBytes(16).toString('hex');
      fs.writeFileSync(path.join(UPDIR, id), buf);
      fs.writeFileSync(path.join(UPDIR, id + '.json'), JSON.stringify({ type, nome: decodeURIComponent(req.headers['x-filename'] || ''), size: buf.length, em: Date.now() }));
      return send(res, 200, { id, contentType: type });
    }
    m = /^\/api\/assets\/([a-f0-9]{32})$/.exec(p);
    if (m && req.method === 'DELETE') {
      if (r !== 'admin') return send(res, 403, { error: 'Somente o SESMT.' });
      for (const f of [m[1], m[1] + '.json']) fs.rmSync(path.join(UPDIR, f), { force: true });
      return send(res, 200, { ok: true });
    }
    m = /^\/_blob\/([a-f0-9]{32})$/.exec(p);
    if (m) {
      if (!canRead(r)) return send(res, 401, 'login', 'text/plain');
      const f = path.join(UPDIR, m[1]);
      if (!fs.existsSync(f)) return send(res, 404, 'Arquivo não encontrado. Anexe de novo nesta turma.', 'text/plain; charset=utf-8');
      let meta = {}; try { meta = JSON.parse(fs.readFileSync(f + '.json', 'utf8')); } catch (e) {}
      res.writeHead(200, { 'Content-Type': meta.type || 'application/octet-stream', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
      return fs.createReadStream(f).pipe(res);
    }

    // backup: baixa todos os dados em um JSON
    if (p === '/api/backup') {
      if (r !== 'admin') return send(res, 403, { error: 'Somente o SESMT.' });
      return send(res, 200, JSON.stringify(db, null, 1), 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="backup_treinamentos_${new Date().toISOString().slice(0, 10)}.json"` });
    }

    // arquivos do app
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'método', 'text/plain');
    let f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    const ext = path.extname(f);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' || f.endsWith('sw.js') ? 'no-cache' : 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    if (e && e.code === 413) return send(res, 413, { error: 'Arquivo acima de 32 MB.' });
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: 'Erro no servidor.' });
  }
});
server.listen(PORT, () => console.log(`Controle de Treinamentos rodando na porta ${PORT}. Dados em ${DATA}.`));
