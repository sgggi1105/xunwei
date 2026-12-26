'use strict';

/* 生成一份干净的 SQLite 快照（含 WAL 中尚未落盘的数据），用于备份或上传到云端服务器
   用法：npm run snapshot [-- --out backup/xxx.db] */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.XUNWEI_DATA_DIR || path.join(ROOT, 'data');
const SRC = path.join(DATA_DIR, 'xunwei.db');

if (!fs.existsSync(SRC)) {
  console.error('找不到数据库：' + SRC + '（先运行 npm start 生成，或用 XUNWEI_DATA_DIR 指定）');
  process.exit(1);
}

const outIdx = process.argv.indexOf('--out');
const d = new Date();
const pad = n => String(n).padStart(2, '0');
const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const DEST = outIdx > -1 && process.argv[outIdx + 1]
  ? path.resolve(process.cwd(), process.argv[outIdx + 1])
  : path.join(ROOT, 'backup', `xunwei-snapshot-${stamp}.db`);

fs.mkdirSync(path.dirname(DEST), { recursive: true });
if (fs.existsSync(DEST)) fs.rmSync(DEST);

const db = new DatabaseSync(SRC);
try {
  db.exec(`VACUUM INTO '${DEST.replace(/'/g, "''")}'`);
  const check = new DatabaseSync(DEST, { readOnly: true });
  const count = t => check.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  const summary = {
    users: count('users'),
    friendships: count('friendships'),
    recipes: count('recipes'),
    likes: count('likes'),
    notices: count('notices')
  };
  check.close();
  console.log('快照已生成：' + DEST);
  console.log('内容：' + JSON.stringify(summary));
  console.log('上传到云端时，把它重命名为 xunwei.db 放进服务器数据卷（XUNWEI_DATA_DIR）即可。');
} finally {
  db.close();
}
