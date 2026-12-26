'use strict';

const crypto = require('node:crypto');
const { db, now, publicUser } = require('./db');

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const SECRET_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function randomFrom(alphabet, len) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function hashCode(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function newCode() {
  for (let i = 0; i < 40; i++) {
    const code = randomFrom(CODE_ALPHABET, 6);
    if (!db.prepare('SELECT 1 FROM users WHERE code = ?').get(code)) return code;
  }
  throw new HttpError(500, '邀请码生成失败，请重试');
}

function newSecret() {
  return randomFrom(SECRET_ALPHABET, 4) + '-' + randomFrom(SECRET_ALPHABET, 4) + '-' + randomFrom(SECRET_ALPHABET, 4);
}

function createSession(code) {
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO sessions (token, code, created_at) VALUES (?, ?, ?)').run(token, code, now());
  return token;
}

function register(nickname, avatar) {
  const name = String(nickname || '').trim().slice(0, 24);
  if (!name) throw new HttpError(400, '请先填个昵称');
  const av = String(avatar || '🍳').slice(0, 200000);
  const code = newCode();
  const secret = newSecret();
  db.prepare('INSERT INTO users (code, nickname, avatar, secret_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(code, name, av, hashCode(secret), now());
  const token = createSession(code);
  return { code, token, secret, nickname: name, avatar: av };
}

function login(code, secret) {
  const c = String(code || '').trim().toUpperCase();
  const s = String(secret || '').trim();
  if (!c || !s) throw new HttpError(400, '请填写邀请码和恢复口令');
  const user = db.prepare('SELECT * FROM users WHERE code = ?').get(c);
  if (!user || user.secret_hash !== hashCode(s)) throw new HttpError(401, '邀请码或恢复口令不对');
  const token = createSession(user.code);
  return { code: user.code, token, nickname: user.nickname, avatar: user.avatar };
}

function requireAuth(req) {
  const token = String(req.headers['x-token'] || req.headers.authorization?.replace(/^Bearer\s+/i, '') || '').trim();
  if (!token) throw new HttpError(401, '请先登录');
  const row = db.prepare('SELECT code FROM sessions WHERE token = ?').get(token);
  if (!row) throw new HttpError(401, '登录已失效，请用恢复口令重新登录');
  const user = publicUser(row.code);
  if (!user) throw new HttpError(401, '账号不存在');
  return user.code;
}

function assertSelf(me, code) {
  if (String(code || '').toUpperCase() !== me) throw new HttpError(403, '不能代表别人操作');
}

module.exports = { HttpError, register, login, requireAuth, assertSelf, hashCode };
