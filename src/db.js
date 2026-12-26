'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.XUNWEI_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'xunwei.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  code TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🍳',
  secret_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  code TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS friend_requests (
  from_code TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  to_code TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (from_code, to_code)
);

CREATE TABLE IF NOT EXISTS friendships (
  a TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  b TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (a, b)
);

CREATE TABLE IF NOT EXISTS recipes (
  owner TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id)
);

CREATE TABLE IF NOT EXISTS likes (
  from_code TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  recipe_owner TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  recipe_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (from_code, recipe_owner, recipe_id)
);

CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_code TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  from_code TEXT NOT NULL,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_owner TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  recipe_id TEXT NOT NULL,
  author_code TEXT NOT NULL REFERENCES users(code) ON DELETE CASCADE,
  text TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'c0',
  clip INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recipes_owner ON recipes(owner, is_public);
CREATE INDEX IF NOT EXISTS idx_notes_target ON notes(recipe_owner, recipe_id);
CREATE INDEX IF NOT EXISTS idx_notices_to ON notices(to_code, id DESC);
CREATE INDEX IF NOT EXISTS idx_likes_target ON likes(recipe_owner, recipe_id);
`);

function now() {
  return new Date().toISOString();
}

function pair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function areFriends(a, b) {
  if (!a || !b || a === b) return false;
  const [x, y] = pair(a, b);
  return !!db.prepare('SELECT 1 FROM friendships WHERE a = ? AND b = ?').get(x, y);
}

function addNotice(to, from, type, text) {
  if (!to || to === from) return;
  db.prepare('INSERT INTO notices (to_code, from_code, type, text, at) VALUES (?, ?, ?, ?, ?)')
    .run(to, from, type, text, now());
}

function publicUser(code) {
  return db.prepare('SELECT code, nickname, avatar, created_at FROM users WHERE code = ?').get(code) || null;
}

function dishCount(code) {
  return db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE owner = ? AND is_public = 1').get(code).n;
}

module.exports = { db, now, pair, areFriends, addNotice, publicUser, dishCount, DATA_DIR };
