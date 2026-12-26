'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 39000 + Math.floor(Math.random() * 4000);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'xunwei-smoke-'));

async function api(method, p, body, token) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Token'] = token;
  const res = await fetch(BASE + p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(BASE + '/');
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('服务未能启动');
}

(async () => {
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', XUNWEI_DATA_DIR: TMP },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await waitReady();

    const index = await fetch(BASE + '/');
    assert.equal(index.status, 200);
    assert.match(await index.text(), /旬味/);

    const a = await api('POST', '/api/user/register', { nickname: '阿旬', avatar: '🍵' });
    assert.equal(a.status, 200);
    assert.match(a.data.code, /^[A-Z0-9]{6}$/);
    assert.ok(a.data.token && a.data.secret);

    const b = await api('POST', '/api/user/register', { nickname: '小味', avatar: '🍳' });
    assert.equal(b.status, 200);

    const relogin = await api('POST', '/api/user/login', { code: a.data.code, secret: a.data.secret });
    assert.equal(relogin.status, 200);
    assert.equal(relogin.data.nickname, '阿旬');

    const partial = await api('PUT', `/api/user/${a.data.code}`, { nickname: '阿旬改名' }, a.data.token);
    assert.equal(partial.status, 200);
    assert.equal(partial.data.avatar, '🍵');
    await api('PUT', `/api/user/${a.data.code}`, { nickname: '阿旬' }, a.data.token);

    const badLogin = await api('POST', '/api/user/login', { code: a.data.code, secret: 'WRONG-CODE' });
    assert.equal(badLogin.status, 401);

    const impersonate = await api('GET', `/api/friends/${b.data.code}`, undefined, a.data.token);
    assert.equal(impersonate.status, 403);

    const req = await api('POST', '/api/friend/request', { from: a.data.code, to: b.data.code }, a.data.token);
    assert.equal(req.status, 200);
    const pending = await api('GET', `/api/requests/${b.data.code}`, undefined, b.data.token);
    assert.equal(pending.data.requests.length, 1);
    assert.equal(pending.data.requests[0].from, a.data.code);

    const acc = await api('POST', '/api/friend/accept', { me: b.data.code, other: a.data.code }, b.data.token);
    assert.equal(acc.status, 200);
    const fl = await api('GET', `/api/friends/${a.data.code}`, undefined, a.data.token);
    assert.equal(fl.data.friends.length, 1);
    assert.equal(fl.data.friends[0].code, b.data.code);

    const recipe = {
      id: 'rSmoke001', name: '味噌汤', coverType: 'emoji', coverValue: '🍲',
      category: '主菜', ingredients: [{ name: '味噌', amount: '20', unit: 'g' }],
      steps: ['煮开', '化开味噌'], taste: 5, look: 4, servings: 2
    };
    const pub = await api('POST', '/api/recipe/publish', { owner: a.data.code, recipe }, a.data.token);
    assert.equal(pub.status, 200);

    const visit = await api('GET', `/api/recipes/${a.data.code}?viewer=${b.data.code}`, undefined, b.data.token);
    assert.equal(visit.status, 200);
    assert.equal(visit.data.recipes.length, 1);
    assert.equal(visit.data.recipes[0].name, '味噌汤');
    assert.equal(visit.data.recipes[0].likes, 0);

    const like = await api('POST', '/api/like', { from: b.data.code, id: 'rSmoke001' }, b.data.token);
    assert.equal(like.data.liked, true);
    assert.equal(like.data.likes, 1);
    const unlike = await api('POST', '/api/like', { from: b.data.code, id: 'rSmoke001' }, b.data.token);
    assert.equal(unlike.data.liked, false);
    assert.equal(unlike.data.likes, 0);
    await api('POST', '/api/like', { from: b.data.code, id: 'rSmoke001' }, b.data.token);

    const steal = await api('POST', '/api/steal', { from: b.data.code, id: 'rSmoke001' }, b.data.token);
    assert.equal(steal.status, 200);
    assert.equal(steal.data.recipe.name, '味噌汤');

    // 饭友贴便签 + 可见性
    const c = await api('POST', '/api/user/register', { nickname: '路人', avatar: '🍵' });
    assert.equal(c.status, 200);
    const note = await api('POST', '/api/note', { owner: a.data.code, recipeId: 'rSmoke001', text: '下次少放盐', color: 'c2', clip: true }, b.data.token);
    assert.equal(note.status, 200);
    assert.equal(note.data.note.author.nickname, '小味');
    assert.equal(note.data.note.clip, true);
    const notesForOwner = await api('GET', `/api/notes/${a.data.code}/rSmoke001`, undefined, a.data.token);
    assert.equal(notesForOwner.status, 200);
    assert.equal(notesForOwner.data.notes.length, 1);
    const notesForFriend = await api('GET', `/api/notes/${a.data.code}/rSmoke001`, undefined, b.data.token);
    assert.equal(notesForFriend.data.notes.length, 1);
    const notesForStranger = await api('GET', `/api/notes/${a.data.code}/rSmoke001`, undefined, c.data.token);
    assert.equal(notesForStranger.data.notes.length, 0);
    const strangerNote = await api('POST', '/api/note', { owner: a.data.code, recipeId: 'rSmoke001', text: '插一脚' }, c.data.token);
    assert.equal(strangerNote.status, 403);
    const ownNote = await api('POST', '/api/note', { owner: a.data.code, recipeId: 'rSmoke001', text: '自己的' }, a.data.token);
    assert.equal(ownNote.status, 400);
    const noteDelOther = await api('POST', '/api/note/delete', { id: note.data.note.id }, c.data.token);
    assert.equal(noteDelOther.status, 404);
    const noteDel = await api('POST', '/api/note/delete', { id: note.data.note.id }, b.data.token);
    assert.equal(noteDel.status, 200);

    const notices = await api('GET', `/api/notices/${a.data.code}`, undefined, a.data.token);
    assert.ok(notices.data.notices.some(n => n.type === 'like'));
    assert.ok(notices.data.notices.some(n => n.type === 'steal'));
    assert.ok(notices.data.notices.some(n => n.type === 'note'));
    assert.ok(notices.data.notices.some(n => n.type === 'friend_ok'));

    const readAll = await api('POST', '/api/notices/read', { code: a.data.code }, a.data.token);
    assert.equal(readAll.status, 200);
    const after = await api('GET', `/api/notices/${a.data.code}`, undefined, a.data.token);
    assert.ok(after.data.notices.every(n => n.read));

    await api('POST', '/api/recipe/unpublish', { owner: a.data.code, id: 'rSmoke001' }, a.data.token);
    const empty = await api('GET', `/api/recipes/${a.data.code}?viewer=${b.data.code}`, undefined, b.data.token);
    assert.equal(empty.data.recipes.length, 0);

    const clear = await api('POST', '/api/notices/clear', { code: a.data.code }, a.data.token);
    assert.equal(clear.status, 200);

    console.log('smoke test OK: 注册/恢复登录/鉴权/好友/发布/点赞/偷走/通知/撤回全部通过');
  } finally {
    child.kill();
    await new Promise(r => child.once('exit', r));
    fs.rmSync(TMP, { recursive: true, force: true });
    if (stderr.trim()) console.error(stderr.trim());
  }
})().catch(err => {
  console.error('smoke test FAILED:', err);
  process.exitCode = 1;
});
