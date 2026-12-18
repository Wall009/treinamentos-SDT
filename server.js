// SESMT · AA Alternativa — servidor único dos 3 módulos (Extintores, Treinamentos, Ocorrências)
// Node.js + Express + SQLite. Login único (e-mail + senha) e permissão por módulo: sem acesso, ver ou editar.
// Dados em DATA_DIR (monte um volume em /data no EasyPanel).
'use strict';
const express = require('express');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const PORT = +process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UP = path.join(DATA, 'uploads');
const BK = path.join(DATA, 'backups');
fs.mkdirSync(UP, { recursive: true });
fs.mkdirSync(BK, { recursive: true });

/* ---------- módulos ---------- */
const MODS = {
  ext: { nome: 'Extintores', cols: ['equipamentos', 'inspecoes', 'ncs'] },
  trein: { nome: 'Treinamentos', cols: ['turmas', 'colaboradores', 'externos', 'pdi'] },
  ocor: { nome: 'Ocorrências', cols: ['ocorrencias', 'acoes', 'config'] }
};
const NIVEIS = ['none', 'view', 'edit'];

/* ---------- segredo da sessão ---------- */
let SECRET = process.env.APP_SECRET || process.env.SESSION_SECRET;
if (!SECRET) {
  const f = path.join(DATA, '.secret');
  if (fs.existsSync(f)) SECRET = fs.readFileSync(f, 'utf8').trim();
  else { SECRET = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, SECRET, { mode: 0o600 }); }
}
const uid = () => crypto.randomBytes(12).toString('hex');

/* ---------- banco ---------- */
const DBFILE = path.join(DATA, 'ssma.db');
const db = new Database(DBFILE);
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS docs(col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(col,id));
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, nome TEXT NOT NULL, email TEXT UNIQUE NOT NULL, senha TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'user', perms TEXT NOT NULL DEFAULT '{}', ativo INTEGER NOT NULL DEFAULT 1, criado INTEGER);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, mod TEXT NOT NULL, nome TEXT, tipo TEXT, tamanho INTEGER, criado INTEGER, por TEXT);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
`);

const Q = {
  list: db.prepare('SELECT id,data FROM docs WHERE col=?'),
  get: db.prepare('SELECT data FROM docs WHERE col=? AND id=?'),
  put: db.prepare('INSERT INTO docs(col,id,data,updated) VALUES(?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data, updated=excluded.updated'),
  del: db.prepare('DELETE FROM docs WHERE col=? AND id=?'),
  count: db.prepare('SELECT COUNT(*) n FROM docs WHERE col LIKE ?'),
  user: db.prepare('SELECT * FROM users WHERE id=? AND ativo=1'),
  userByEmail: db.prepare('SELECT * FROM users WHERE email=? AND ativo=1')
};

/* ---------- primeiro acesso ---------- */
if (!db.prepare('SELECT COUNT(*) n FROM users').get().n) {
  const email = (process.env.ADMIN_EMAIL || 'admin@sesmt.local').trim().toLowerCase();
  const senha = process.env.ADMIN_PASSWORD || 'Trocar@123';
  db.prepare('INSERT INTO users(id,nome,email,senha,papel,perms,ativo,criado) VALUES(?,?,?,?,?,?,?,?)')
    .run(uid(), process.env.ADMIN_NAME || 'Administrador SESMT', email, bcrypt.hashSync(senha, 10), 'admin', '{}', 1, Date.now());
  console.log(`[setup] Administrador criado: ${email}${process.env.ADMIN_PASSWORD ? '' : ' (senha padrão Trocar@123 — troque no primeiro acesso)'}`);
}

/* ---------- dados iniciais (uma única vez) ---------- */
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
function putDocs(mod, col, obj) {
  const t = db.transaction(() => { for (const [id, d] of Object.entries(obj || {})) Q.put.run(mod + ':' + col, id, JSON.stringify(d), Date.now()); });
  t();
}
function seedOnce() {
  const SEED = path.join(__dirname, 'seed');
  const done = k => db.prepare('SELECT 1 FROM meta WHERE k=?').get(k);
  const mark = k => db.prepare('INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)').run(k, String(Date.now()));
  if (!done('seed_ext')) {
    const f = path.join(SEED, 'ext', 'data.json');
    if (fs.existsSync(f) && !Q.count.get('ext:%').n) {
      const d = readJson(f);
      for (const c of MODS.ext.cols) putDocs('ext', c, d[c]);
      const su = path.join(SEED, 'ext', 'uploads');
      if (fs.existsSync(su)) for (const n of fs.readdirSync(su)) {
        if (n.endsWith('.type')) continue;
        let tipo = 'application/octet-stream';
        try { tipo = fs.readFileSync(path.join(su, n + '.type'), 'utf8').trim(); } catch { }
        fs.copyFileSync(path.join(su, n), path.join(UP, n));
        db.prepare('INSERT OR IGNORE INTO files(id,mod,nome,tipo,tamanho,criado,por) VALUES(?,?,?,?,?,?,?)')
          .run(n, 'ext', 'foto', tipo, fs.statSync(path.join(su, n)).size, Date.now(), null);
      }
      console.log('[seed] Extintores: dados iniciais carregados.');
    }
    mark('seed_ext');
  }
  if (!done('seed_trein')) {
    if (!Q.count.get('trein:%').n) {
      let n = 0;
      for (const c of MODS.trein.cols) {
        const f = path.join(SEED, 'trein', c + '.json');
        if (fs.existsSync(f)) { putDocs('trein', c, readJson(f)); n++; }
      }
      if (n) console.log('[seed] Treinamentos: dados iniciais carregados.');
    }
    mark('seed_trein');
  }
}
seedOnce();

/* ---------- sessão (cookie assinado) ---------- */
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const makeToken = u => { const p = Buffer.from(JSON.stringify({ u, exp: Date.now() + 30 * 864e5 })).toString('base64url'); return p + '.' + sign(p); };
function readToken(t) {
  if (!t || !t.includes('.')) return null;
  const [p, s] = t.split('.');
  const good = sign(p);
  if (!s || s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o.u : null; } catch { return null; }
}
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));

const parsePerms = s => { try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
const nivel = (u, mod) => u.papel === 'admin' ? 'edit' : (NIVEIS.includes(parsePerms(u.perms)[mod]) ? parsePerms(u.perms)[mod] : 'none');
const permsOf = u => Object.fromEntries(Object.keys(MODS).map(m => [m, nivel(u, m)]));
const pub = u => ({ id: u.id, nome: u.nome, email: u.email, papel: u.papel, ativo: !!u.ativo, perms: permsOf(u) });

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Referrer-Policy', 'same-origin'); res.set('X-Frame-Options', 'SAMEORIGIN'); next(); });
app.use('/api', express.json({ limit: '60mb' }));

function auth(req, res, next) {
  const id = readToken(cookies(req).sid);
  const u = id && Q.user.get(id);
  if (!u) return res.status(401).json({ erro: 'Faça login.', error: 'login' });
  req.user = u; next();
}
const admin = (req, res, next) => req.user.papel === 'admin' ? next() : res.status(403).json({ erro: 'Somente administradores.', error: 'permission_denied' });
const need = (mod, min) => (req, res, next) => {
  const n = nivel(req.user, mod);
  if (NIVEIS.indexOf(n) >= NIVEIS.indexOf(min)) return next();
  res.status(403).json({ erro: min === 'edit' ? 'Você só tem permissão para visualizar este módulo.' : 'Sem acesso a este módulo.', error: 'permission_denied' });
};

/* ---------- login ---------- */
const tries = new Map();
app.post('/api/login', (req, res) => {
  const ip = req.ip, now = Date.now();
  const t = (tries.get(ip) || []).filter(x => now - x < 15 * 60e3);
  if (t.length >= 10) return res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos.' });
  const email = String(req.body?.email || '').trim().toLowerCase();
  const u = Q.userByEmail.get(email);
  if (!u || !bcrypt.compareSync(String(req.body?.senha || ''), u.senha)) {
    t.push(now); tries.set(ip, t);
    return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
  }
  tries.delete(ip);
  res.set('Set-Cookie', `sid=${makeToken(u.id)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 86400}${req.secure ? '; Secure' : ''}`);
  res.json(pub(u));
});
app.post('/api/logout', (req, res) => { res.set('Set-Cookie', 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json(pub(req.user)));
app.post('/api/me/senha', auth, (req, res) => {
  const { atual, nova } = req.body || {};
  if (!bcrypt.compareSync(String(atual || ''), req.user.senha)) return res.status(400).json({ erro: 'Senha atual incorreta.' });
  if (String(nova || '').length < 8) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 8 caracteres.' });
  db.prepare('UPDATE users SET senha=? WHERE id=?').run(bcrypt.hashSync(String(nova), 10), req.user.id);
  res.json({ ok: true });
});

/* ---------- usuários ---------- */
const cleanPerms = p => Object.fromEntries(Object.keys(MODS).map(m => [m, NIVEIS.includes(p?.[m]) ? p[m] : 'none']));
app.get('/api/users', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY nome').all();
  res.json(req.user.papel === 'admin' ? rows.map(pub) : rows.filter(u => u.ativo).map(u => ({ id: u.id, nome: u.nome })));
});
app.post('/api/users', auth, admin, (req, res) => {
  const { nome, email, senha, papel, perms } = req.body || {};
  const e = String(email || '').trim().toLowerCase();
  if (!String(nome || '').trim() || !/^\S+@\S+\.\S+$/.test(e)) return res.status(400).json({ erro: 'Informe nome e e-mail válidos.' });
  if (String(senha || '').length < 8) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 8 caracteres.' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(e)) return res.status(400).json({ erro: 'Já existe um usuário com este e-mail.' });
  const id = uid();
  db.prepare('INSERT INTO users(id,nome,email,senha,papel,perms,ativo,criado) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, String(nome).trim(), e, bcrypt.hashSync(String(senha), 10), papel === 'admin' ? 'admin' : 'user', JSON.stringify(cleanPerms(perms)), 1, Date.now());
  emit('ocor', 'users');
  res.json(pub(db.prepare('SELECT * FROM users WHERE id=?').get(id)));
});
app.patch('/api/users/:id', auth, admin, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado.' });
  const b = req.body || {};
  const papel = b.papel !== undefined ? (b.papel === 'admin' ? 'admin' : 'user') : u.papel;
  const ativo = b.ativo !== undefined ? (b.ativo ? 1 : 0) : u.ativo;
  if (u.papel === 'admin' && (papel !== 'admin' || !ativo)) {
    const n = db.prepare("SELECT COUNT(*) n FROM users WHERE papel='admin' AND ativo=1").get().n;
    if (n <= 1) return res.status(400).json({ erro: 'Precisa existir pelo menos um administrador ativo.' });
  }
  let senha = u.senha;
  if (b.senha !== undefined) { if (String(b.senha).length < 8) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 8 caracteres.' }); senha = bcrypt.hashSync(String(b.senha), 10); }
  const nome = b.nome !== undefined && String(b.nome).trim() ? String(b.nome).trim() : u.nome;
  const perms = b.perms !== undefined ? JSON.stringify(cleanPerms(b.perms)) : u.perms;
  db.prepare('UPDATE users SET nome=?,papel=?,ativo=?,senha=?,perms=? WHERE id=?').run(nome, papel, ativo, senha, perms, u.id);
  emit('ocor', 'users');
  res.json(pub(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)));
});

/* ---------- tempo real (um canal por módulo) ---------- */
const clients = { ext: new Set(), trein: new Set(), ocor: new Set() };
function emit(mod, col) {
  const msg = mod === 'ext' ? `data: ${JSON.stringify({ coll: col })}\n\n`
    : mod === 'trein' ? `event: change\ndata: ${col}\n\n`
      : `event: change\ndata: ${JSON.stringify({ col })}\n\n`;
  for (const r of clients[mod]) r.write(msg);
}
setInterval(() => { for (const s of Object.values(clients)) for (const r of s) r.write(': ping\n\n'); }, 25000);

/* ---------- rotas por módulo ---------- */
const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const TIPOS_OK = /^(image\/(jpeg|png|gif|webp|heic|heif)|application\/pdf)$/;

function rows(mod, col) { return Q.list.all(mod + ':' + col).map(r => ({ id: r.id, data: JSON.parse(r.data) })); }

for (const mod of Object.keys(MODS)) {
  const base = '/api/' + mod;
  const cols = MODS[mod].cols;
  const view = [auth, need(mod, 'view')], edit = [auth, need(mod, 'edit')];
  // ext usa /c/, os demais /col/
  const seg = mod === 'ext' ? 'c' : 'col';
  const colOk = (req, res, next) => (cols.includes(req.params.col) && (!req.params.id || ID_RE.test(req.params.id))) ? next() : res.status(404).json({ erro: 'Caminho inválido.', error: 'rota' });

  app.get(`${base}/events`, view, (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders(); res.write('retry: 3000\n\n');
    clients[mod].add(res);
    req.on('close', () => clients[mod].delete(res));
  });

  app.get(`${base}/${seg}/:col`, view, colOk, (req, res) => {
    const L = rows(mod, req.params.col);
    if (mod === 'trein') return res.json({ docs: Object.fromEntries(L.map(r => [r.id, r.data])) });
    res.json(L);
  });
  app.get(`${base}/${seg}/:col/:id`, view, colOk, (req, res) => {
    const r = Q.get.get(mod + ':' + req.params.col, req.params.id);
    if (!r) return mod === 'ocor' ? res.json({ id: req.params.id, exists: false }) : res.status(404).json({ error: 'not_found', erro: 'Não encontrado.' });
    const data = JSON.parse(r.data);
    res.json(mod === 'ocor' ? { id: req.params.id, exists: true, data } : { id: req.params.id, data });
  });
  app.put(`${base}/${seg}/:col/:id`, edit, colOk, (req, res) => {
    if (!isObj(req.body)) return res.status(400).json({ erro: 'Documento inválido.', error: 'invalid' });
    Q.put.run(mod + ':' + req.params.col, req.params.id, JSON.stringify(req.body), Date.now());
    emit(mod, req.params.col); res.json({ ok: true });
  });
  app.patch(`${base}/${seg}/:col/:id`, edit, colOk, (req, res) => {
    if (!isObj(req.body)) return res.status(400).json({ erro: 'Documento inválido.', error: 'invalid' });
    const r = Q.get.get(mod + ':' + req.params.col, req.params.id);
    if (!r) return res.status(404).json({ erro: 'Documento não existe.', error: 'not_found' });
    Q.put.run(mod + ':' + req.params.col, req.params.id, JSON.stringify({ ...JSON.parse(r.data), ...req.body }), Date.now());
    emit(mod, req.params.col); res.json({ ok: true });
  });
  app.delete(`${base}/${seg}/:col/:id`, edit, colOk, (req, res) => {
    Q.del.run(mod + ':' + req.params.col, req.params.id);
    emit(mod, req.params.col); res.json({ ok: true });
  });

  // anexos (fotos e PDFs)
  const upload = [...edit, express.raw({ type: () => true, limit: '32mb' }), (req, res) => {
    const tipo = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!TIPOS_OK.test(tipo)) return res.status(415).json({ erro: 'Envie apenas imagens ou PDF.', error: 'Envie imagem ou PDF.' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ erro: 'Arquivo vazio.', error: 'Arquivo vazio.' });
    const id = crypto.randomBytes(16).toString('hex');
    let nome = 'arquivo'; try { nome = decodeURIComponent(String(req.headers['x-filename'] || 'arquivo')).slice(0, 150); } catch { }
    fs.writeFileSync(path.join(UP, id), req.body);
    db.prepare('INSERT INTO files(id,mod,nome,tipo,tamanho,criado,por) VALUES(?,?,?,?,?,?,?)').run(id, mod, nome, tipo, req.body.length, Date.now(), req.user.id);
    res.json({ id, url: '/_blob/' + id, contentType: tipo, sizeBytes: req.body.length });
  }];
  app.post(`${base}/${mod === 'trein' ? 'assets' : 'upload'}`, ...upload);
  if (mod === 'trein') app.delete(`${base}/assets/:id`, ...edit, (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(404).end();
    db.prepare("DELETE FROM files WHERE id=? AND mod='trein'").run(req.params.id);
    fs.rmSync(path.join(UP, req.params.id), { force: true });
    res.json({ ok: true });
  });

  // backup do módulo (quem edita)
  app.get(`${base}/backup`, ...edit, (req, res) => {
    const hoje = new Date().toISOString().slice(0, 10);
    res.set('Content-Disposition', `attachment; filename="backup-${mod}-${hoje}.json"`);
    if (mod === 'ocor') return res.json({ geradoEm: new Date().toISOString(), docs: cols.flatMap(c => rows(mod, c).map(r => ({ col: c, id: r.id, data: r.data }))) });
    res.json(Object.fromEntries(cols.map(c => [c, Object.fromEntries(rows(mod, c).map(r => [r.id, r.data]))])));
  });
}

/* ---------- arquivos ---------- */
app.get('/_blob/:id', auth, (req, res) => {
  if (!ID_RE.test(req.params.id)) return res.status(404).end();
  const f = db.prepare('SELECT * FROM files WHERE id=?').get(req.params.id);
  if (!f || !fs.existsSync(path.join(UP, f.id))) return res.status(404).type('text/plain; charset=utf-8').send('Arquivo não encontrado. Anexe de novo.');
  if (nivel(req.user, f.mod) === 'none') return res.status(403).end();
  res.set('Content-Type', f.tipo || 'application/octet-stream');
  res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.nome || 'arquivo')}`);
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UP, f.id));
});

/* ---------- resumo do portal ---------- */
app.get('/api/resumo', auth, (req, res) => {
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const out = {};
  const aberto = x => x.status === 'Pendente' || x.status === 'Em andamento';
  if (nivel(req.user, 'ext') !== 'none') out.ext = { ncsAbertas: rows('ext', 'ncs').filter(r => aberto(r.data)).length };
  if (nivel(req.user, 'trein') !== 'none') out.trein = {
    pdiAtrasados: rows('trein', 'pdi').filter(r => (r.data.status === 'Planejado' || r.data.status === 'Em andamento') && r.data.prazo && r.data.prazo < hoje).length,
    turmas: rows('trein', 'turmas').length
  };
  if (nivel(req.user, 'ocor') !== 'none') {
    const a = rows('ocor', 'acoes');
    out.ocor = { acoesAtrasadas: a.filter(r => aberto(r.data) && r.data.prazo && r.data.prazo < hoje).length, ocorrencias: rows('ocor', 'ocorrencias').length };
  }
  res.json(out);
});

/* ---------- administração: backup e importação ---------- */
function importar(mod, body) {
  const cols = MODS[mod].cols; let n = 0;
  const t = db.transaction(() => {
    if (Array.isArray(body?.docs)) {
      for (const d of body.docs) if (cols.includes(d.col) && ID_RE.test(String(d.id)) && isObj(d.data)) { Q.put.run(mod + ':' + d.col, d.id, JSON.stringify(d.data), Date.now()); n++; }
    } else {
      const src = isObj(body?.docs) ? body.docs : body;
      for (const c of cols) for (const [id, d] of Object.entries(src?.[c] || {})) if (ID_RE.test(id) && isObj(d)) { Q.put.run(mod + ':' + c, id, JSON.stringify(d), Date.now()); n++; }
    }
  });
  t();
  return n;
}
app.post('/api/admin/import/:mod', auth, admin, (req, res) => {
  if (!MODS[req.params.mod]) return res.status(404).json({ erro: 'Módulo inexistente.' });
  const n = importar(req.params.mod, req.body);
  for (const c of MODS[req.params.mod].cols) emit(req.params.mod, c);
  res.json({ ok: true, importados: n });
});
app.get('/api/admin/backup', auth, admin, (req, res) => {
  res.set('Content-Disposition', `attachment; filename="backup-ssma-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({
    geradoEm: new Date().toISOString(),
    modulos: Object.fromEntries(Object.entries(MODS).map(([m, c]) => [m, Object.fromEntries(c.cols.map(k => [k, Object.fromEntries(rows(m, k).map(r => [r.id, r.data]))]))])),
    usuarios: db.prepare('SELECT id,nome,email,papel,perms,ativo FROM users').all()
  });
});

/* ---------- cópia diária do banco ---------- */
async function backupDiario() {
  try {
    const f = path.join(BK, `ssma-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(f)) await db.backup(f);
    const all = fs.readdirSync(BK).filter(x => x.startsWith('ssma-')).sort();
    for (const x of all.slice(0, -14)) fs.rmSync(path.join(BK, x), { force: true });
  } catch (e) { console.error('[backup]', e.message); }
}
setTimeout(backupDiario, 5000); setInterval(backupDiario, 6 * 3600e3);

/* ---------- app ---------- */
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, p) => { if (/\.(html|js)$|manifest\.webmanifest$/.test(p)) res.set('Cache-Control', 'no-cache'); }
}));
app.get('*', (req, res) => req.path.startsWith('/api/') ? res.status(404).json({ erro: 'Rota inexistente.' }) : res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => console.log(`SESMT unificado rodando na porta ${PORT} — dados em ${DATA}`));
