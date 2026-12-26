'use strict';

const { db, now, pair, areFriends, addNotice, publicUser, dishCount } = require('./db');
const { HttpError, register, login, requireAuth, assertSelf } = require('./auth');

function friendDisplay(code) {
  const u = publicUser(code);
  return u ? { code: u.code, nickname: u.nickname, avatar: u.avatar, dishCount: dishCount(code) } : null;
}

function findVisibleRecipe(id, me) {
  const row = db.prepare('SELECT * FROM recipes WHERE id = ? AND is_public = 1').get(String(id || ''));
  if (!row) throw new HttpError(404, '这道菜不在小院里');
  if (row.owner !== me && !areFriends(me, row.owner)) throw new HttpError(403, '还不是饭友，先互加一下吧');
  return row;
}

function recipeWithStats(row, me) {
  let recipe;
  try {
    recipe = JSON.parse(row.data);
  } catch {
    recipe = {};
  }
  const likes = db.prepare('SELECT COUNT(*) AS n FROM likes WHERE recipe_owner = ? AND recipe_id = ?')
    .get(row.owner, row.id).n;
  const likedByMe = !!db.prepare('SELECT 1 FROM likes WHERE from_code = ? AND recipe_owner = ? AND recipe_id = ?')
    .get(me, row.owner, row.id);
  return { ...recipe, id: row.id, likes, likedByMe, updatedAt: row.updated_at };
}

function handleApi(req, res, url, body) {
  const p = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = req.method.toUpperCase();
  const q = url.searchParams;
  const b = body || {};

  if (p === 'user/register' && method === 'POST') return register(b.nickname, b.avatar);
  if (p === 'user/login' && method === 'POST') return login(b.code, b.secret);

  if (/^user\/[^/]+$/.test(p)) {
    const me = requireAuth(req);
    const code = decodeURIComponent(p.split('/')[1]).toUpperCase();
    if (method === 'GET') {
      const u = publicUser(code);
      if (!u) throw new HttpError(404, '没有这位饭友');
      if (code !== me && !areFriends(me, code)) throw new HttpError(403, '还不是饭友');
      return { ...u, dishCount: dishCount(code) };
    }
    if (method === 'PUT') {
      assertSelf(me, code);
      const nickname = String(b.nickname ?? '').trim().slice(0, 24);
      const avatar = String(b.avatar ?? '🍳').slice(0, 200000);
      if (!nickname) throw new HttpError(400, '昵称不能为空');
      db.prepare('UPDATE users SET nickname = ?, avatar = ? WHERE code = ?').run(nickname, avatar, me);
      return { code: me, nickname, avatar };
    }
  }

  if (p === 'friend/request' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.from);
    const to = String(b.to || '').trim().toUpperCase();
    if (to === me) throw new HttpError(400, '不能加自己');
    const target = publicUser(to);
    if (!target) throw new HttpError(404, '找不到这个邀请码');
    if (areFriends(me, to)) throw new HttpError(400, '已经是饭友啦');
    const back = db.prepare('SELECT 1 FROM friend_requests WHERE from_code = ? AND to_code = ?').get(to, me);
    if (back) {
      db.prepare('DELETE FROM friend_requests WHERE from_code = ? AND to_code = ?').run(to, me);
      const [x, y] = pair(me, to);
      db.prepare('INSERT OR IGNORE INTO friendships (a, b, created_at) VALUES (?, ?, ?)').run(x, y, now());
      const fromU = publicUser(me);
      addNotice(to, me, 'friend_ok', `${fromU.nickname} 已同意成为饭友`);
      addNotice(me, to, 'friend_ok', `${target.nickname} 已同意成为饭友`);
      return { ok: true, mutual: true };
    }
    db.prepare('INSERT OR IGNORE INTO friend_requests (from_code, to_code, created_at) VALUES (?, ?, ?)')
      .run(me, to, now());
    const fromU = publicUser(me);
    addNotice(to, me, 'friend_req', `${fromU.nickname} 想和你成为饭友`);
    return { ok: true };
  }

  if (p === 'friend/accept' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.me);
    const other = String(b.other || '').trim().toUpperCase();
    const row = db.prepare('SELECT 1 FROM friend_requests WHERE from_code = ? AND to_code = ?').get(other, me);
    if (!row) throw new HttpError(404, '申请已过期或不存在');
    db.prepare('DELETE FROM friend_requests WHERE from_code = ? AND to_code = ?').run(other, me);
    const [x, y] = pair(me, other);
    db.prepare('INSERT OR IGNORE INTO friendships (a, b, created_at) VALUES (?, ?, ?)').run(x, y, now());
    const otherU = publicUser(other);
    addNotice(other, me, 'friend_ok', `${publicUser(me).nickname} 已同意成为饭友`);
    return { ok: true, friend: otherU ? friendDisplay(other) : null };
  }

  if (p === 'friend/remove' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.me);
    const other = String(b.other || '').trim().toUpperCase();
    const [x, y] = pair(me, other);
    db.prepare('DELETE FROM friendships WHERE a = ? AND b = ?').run(x, y);
    db.prepare('DELETE FROM friend_requests WHERE (from_code = ? AND to_code = ?) OR (from_code = ? AND to_code = ?)')
      .run(me, other, other, me);
    return { ok: true };
  }

  if (/^friends\/[^/]+$/.test(p) && method === 'GET') {
    const me = requireAuth(req);
    const code = decodeURIComponent(p.split('/')[1]).toUpperCase();
    assertSelf(me, code);
    const rows = db.prepare('SELECT a, b FROM friendships WHERE a = ? OR b = ? ORDER BY created_at DESC').all(me, me);
    const friends = rows.map(r => friendDisplay(r.a === me ? r.b : r.a)).filter(Boolean);
    return { friends };
  }

  if (/^requests\/[^/]+$/.test(p) && method === 'GET') {
    const me = requireAuth(req);
    const code = decodeURIComponent(p.split('/')[1]).toUpperCase();
    assertSelf(me, code);
    const rows = db.prepare('SELECT from_code FROM friend_requests WHERE to_code = ? ORDER BY created_at DESC').all(me);
    const requests = rows.map(r => ({ from: r.from_code, user: publicUser(r.from_code) })).filter(r => r.user);
    return { requests };
  }

  if (p === 'recipe/publish' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.owner);
    const recipe = b.recipe;
    if (!recipe || typeof recipe !== 'object' || !recipe.id || !recipe.name) {
      throw new HttpError(400, '菜谱数据不完整');
    }
    const data = JSON.stringify(recipe);
    if (data.length > 300000) throw new HttpError(413, '这道菜太大了（含图片请压缩）');
    db.prepare(`INSERT INTO recipes (owner, id, data, is_public, updated_at) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(owner, id) DO UPDATE SET data = excluded.data, is_public = 1, updated_at = excluded.updated_at`)
      .run(me, String(recipe.id), data, now());
    return { ok: true, id: recipe.id };
  }

  if (p === 'recipe/unpublish' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.owner);
    db.prepare('DELETE FROM recipes WHERE owner = ? AND id = ?').run(me, String(b.id || ''));
    db.prepare('DELETE FROM likes WHERE recipe_owner = ? AND recipe_id = ?').run(me, String(b.id || ''));
    return { ok: true };
  }

  if (/^recipes\/[^/]+$/.test(p) && method === 'GET') {
    const me = requireAuth(req);
    const code = decodeURIComponent(p.split('/')[1]).toUpperCase();
    const viewer = String(q.get('viewer') || '').toUpperCase();
    assertSelf(me, viewer);
    if (code !== me && !areFriends(me, code)) throw new HttpError(403, '还不是饭友，先互加一下吧');
    const user = publicUser(code);
    if (!user) throw new HttpError(404, '没有这位饭友');
    const rows = db.prepare('SELECT * FROM recipes WHERE owner = ? AND is_public = 1 ORDER BY updated_at DESC').all(code);
    return { user: { code: user.code, nickname: user.nickname, avatar: user.avatar }, recipes: rows.map(r => recipeWithStats(r, me)) };
  }

  if (p === 'like' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.from);
    const row = findVisibleRecipe(b.id, me);
    const exists = db.prepare('SELECT 1 FROM likes WHERE from_code = ? AND recipe_owner = ? AND recipe_id = ?')
      .get(me, row.owner, row.id);
    let liked;
    if (exists) {
      db.prepare('DELETE FROM likes WHERE from_code = ? AND recipe_owner = ? AND recipe_id = ?')
        .run(me, row.owner, row.id);
      liked = false;
    } else {
      db.prepare('INSERT INTO likes (from_code, recipe_owner, recipe_id, created_at) VALUES (?, ?, ?, ?)')
        .run(me, row.owner, row.id, now());
      liked = true;
      let name = row.id;
      try { name = JSON.parse(row.data).name || name; } catch {}
      addNotice(row.owner, me, 'like', `${publicUser(me).nickname} 赞了你的「${name}」`);
    }
    const likes = db.prepare('SELECT COUNT(*) AS n FROM likes WHERE recipe_owner = ? AND recipe_id = ?')
      .get(row.owner, row.id).n;
    return { liked, likes };
  }

  if (p === 'steal' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.from);
    const row = findVisibleRecipe(b.id, me);
    let recipe;
    try { recipe = JSON.parse(row.data); } catch { throw new HttpError(500, '菜谱读取失败'); }
    addNotice(row.owner, me, 'steal', `${publicUser(me).nickname} 偷走了你的「${recipe.name || row.id}」`);
    return { recipe: { ...recipe, id: row.id } };
  }

  if (/^notices\/[^/]+$/.test(p) && method === 'GET') {
    const me = requireAuth(req);
    const code = decodeURIComponent(p.split('/')[1]).toUpperCase();
    assertSelf(me, code);
    const rows = db.prepare('SELECT id, type, text, read, at FROM notices WHERE to_code = ? ORDER BY id DESC LIMIT 100').all(me);
    return { notices: rows.map(r => ({ ...r, read: !!r.read })) };
  }

  if (p === 'notices/read' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.code);
    if (b.id != null) {
      db.prepare('UPDATE notices SET read = 1 WHERE to_code = ? AND id = ?').run(me, Number(b.id) || 0);
    } else {
      db.prepare('UPDATE notices SET read = 1 WHERE to_code = ?').run(me);
    }
    return { ok: true };
  }

  if (p === 'notices/clear' && method === 'POST') {
    const me = requireAuth(req);
    assertSelf(me, b.code);
    db.prepare('DELETE FROM notices WHERE to_code = ?').run(me);
    return { ok: true };
  }

  throw new HttpError(404, '接口不存在');
}

module.exports = { handleApi, HttpError };
