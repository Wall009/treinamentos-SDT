#!/usr/bin/env node
// Traz os dados (e as fotos/PDFs) de um sistema antigo para o app unificado.
//
//   node tools/migrar-volume.js <ext|trein|ocor> <pasta-do-volume-antigo>
//
// Pastas esperadas do sistema antigo:
//   ext   → db.json + uploads/        (Inspeção de Extintores, volume /data)
//   trein → db/*.json + uploads/      (Controle de Treinamentos, volume /data)
//   ocor  → ocorrencias.db + uploads/ (Ocorrências SSMA, volume /app/data) — traz também os usuários e senhas
//
// Pode rodar quantas vezes precisar: registros com o mesmo código são sobrescritos, nada é apagado.
// O destino é DATA_DIR (padrão: /data no container, ./data fora dele).
'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const [mod, src] = process.argv.slice(2);
const MODS = { ext: ['equipamentos', 'inspecoes', 'ncs'], trein: ['turmas', 'colaboradores', 'externos', 'pdi'], ocor: ['ocorrencias', 'acoes', 'config'] };
if (!MODS[mod] || !src || !fs.existsSync(src)) {
  console.error('Uso: node tools/migrar-volume.js <ext|trein|ocor> <pasta-do-volume-antigo>');
  process.exit(1);
}
const DATA = process.env.DATA_DIR || (fs.existsSync('/data') ? '/data' : path.join(__dirname, '..', 'data'));
const UP = path.join(DATA, 'uploads');
fs.mkdirSync(UP, { recursive: true });
const db = new Database(path.join(DATA, 'ssma.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS docs(col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(col,id));
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, nome TEXT NOT NULL, email TEXT UNIQUE NOT NULL, senha TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'user', perms TEXT NOT NULL DEFAULT '{}', ativo INTEGER NOT NULL DEFAULT 1, criado INTEGER);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, mod TEXT NOT NULL, nome TEXT, tipo TEXT, tamanho INTEGER, criado INTEGER, por TEXT);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
`);
// impede que os dados iniciais (seed) sobrescrevam o que for trazido agora
db.prepare('INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)').run('seed_' + mod, String(Date.now()));

const putDoc = db.prepare('INSERT INTO docs(col,id,data,updated) VALUES(?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data, updated=excluded.updated');
const putFile = db.prepare('INSERT OR REPLACE INTO files(id,mod,nome,tipo,tamanho,criado,por) VALUES(?,?,?,?,?,?,?)');
let nDocs = 0, nFiles = 0, nUsers = 0;

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
const addObj = (col, obj) => { for (const [id, d] of Object.entries(obj || {})) { putDoc.run(mod + ':' + col, id, JSON.stringify(d), Date.now()); nDocs++; } };
const copyFile = (id, nome, tipo) => {
  const f = path.join(src, 'uploads', id);
  if (!fs.existsSync(f)) return;
  fs.copyFileSync(f, path.join(UP, id));
  putFile.run(id, mod, nome || 'arquivo', tipo || 'application/octet-stream', fs.statSync(f).size, Date.now(), null);
  nFiles++;
};

db.transaction(() => {
  if (mod === 'ext') {
    const old = readJson(path.join(src, 'db.json'));
    for (const c of MODS.ext) addObj(c, old[c]);
    const up = path.join(src, 'uploads');
    if (fs.existsSync(up)) for (const n of fs.readdirSync(up)) {
      if (n.endsWith('.type')) continue;
      let tipo = ''; try { tipo = fs.readFileSync(path.join(up, n + '.type'), 'utf8').trim(); } catch { }
      copyFile(n, 'foto', tipo);
    }
  }
  if (mod === 'trein') {
    for (const c of MODS.trein) { const f = path.join(src, 'db', c + '.json'); if (fs.existsSync(f)) addObj(c, readJson(f)); }
    const up = path.join(src, 'uploads');
    if (fs.existsSync(up)) for (const n of fs.readdirSync(up)) {
      if (n.endsWith('.json')) continue;
      let m = {}; try { m = readJson(path.join(up, n + '.json')); } catch { }
      copyFile(n, m.nome, m.type);
    }
  }
  if (mod === 'ocor') {
    const old = new Database(path.join(src, 'ocorrencias.db'), { readonly: true });
    for (const r of old.prepare('SELECT col,id,data FROM docs').all()) { if (MODS.ocor.includes(r.col)) { putDoc.run('ocor:' + r.col, r.id, r.data, Date.now()); nDocs++; } }
    for (const f of old.prepare('SELECT * FROM files').all()) copyFile(f.id, f.nome, f.tipo);
    // usuários: mantém o MESMO id (as ações guardam o id de quem é responsável) e a mesma senha
    for (const u of old.prepare('SELECT * FROM users').all()) {
      const perms = JSON.stringify({ ext: 'none', trein: 'none', ocor: u.papel === 'admin' ? 'edit' : 'view' });
      const ex = db.prepare('SELECT id FROM users WHERE email=?').get(u.email);
      if (ex) { db.prepare('UPDATE users SET id=? WHERE email=?').run(u.id, u.email); }
      else { db.prepare('INSERT INTO users(id,nome,email,senha,papel,perms,ativo,criado) VALUES(?,?,?,?,?,?,?,?)').run(u.id, u.nome, u.email, u.senha, 'user', perms, u.ativo, u.criado || Date.now()); nUsers++; }
    }
  }
})();

console.log(`Pronto (${mod}): ${nDocs} registros, ${nFiles} anexos${mod === 'ocor' ? `, ${nUsers} usuários novos` : ''}. Destino: ${DATA}`);
if (mod === 'ocor') console.log('Os usuários trazidos ficam só com acesso a Ocorrências. Ajuste os demais módulos em "Usuários e permissões".');
