import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as jb from '../src/play.js';
import * as scores from '../src/scores.js';

// Same calls as Cloudflare's storage, on a normal in-memory database.
function setup(old) {
  const db = new DatabaseSync(':memory:'), kv = new Map();
  const sql = { exec(q, ...a) { if (!a.length && q.includes(';')) { db.exec(q); return; } const r = db.prepare(q).all(...a); return { toArray: () => r, one: () => r[0], [Symbol.iterator]: () => r[Symbol.iterator]() }; } };
  scores.schema(sql); if (old) db.exec(old); jb.schema(sql); jb.schema(sql);
  const T = { now: Date.parse('2026-12-25T15:00:00Z') }, H = 3600e3, teams = ['Bears', 'Packers', 'Lions', 'Jets', 'Bills', 'Rams'];
  const game = (k, h, a, start, hs = null, aws = null, state = 'pre', lg = 'nfl') => db.prepare('INSERT OR REPLACE INTO games(k,lg,start,h,a,hs,aws,state) VALUES(?,?,?,?,?,?,?,?)').run(k, lg, start, h, a, hs, aws, state);
  for (let i = 0; i < 30; i++) for (const lg of ['nfl', 'nba']) game(`${lg}p${i}`, teams[i % 6], teams[(i + 1 + (i % 4)) % 6], T.now - (i + 2) * 864e5, 20 + (i % 6) * 2, 21, 'post', lg);
  game('g1', 'Bears', 'Packers', T.now + 3 * H); game('g2', 'Lions', 'Jets', T.now + 6 * H); game('g3', 'Bills', 'Rams', T.now + 9 * H); game('b1', 'Bears', 'Jets', T.now + 7 * H, null, null, 'pre', 'nba');
  const end = (k, hs, aws, state = 'post') => { db.prepare('UPDATE games SET hs=?,aws=?,state=? WHERE k=?').run(hs, aws, state, k); return jb.settle(sql); };
  const user = async (name) => {
    let token; const p = async (path, body) => { const r = await jb.play({ sql, kv: { get: async k => kv.get(k), put: async (k, v) => kv.set(k, v) }, now: T.now, path, body, token, ip: name }); if (r.cookie !== undefined) token = r.cookie; return r.data; };
    const r = await p('join', { name, symbols: ['star', 'moon', 'bolt'] }); assert.ok(!r.error, r.error); return p;
  };
  return { T, H, db, end, user };
}

test('parlay: pays the combined multiplier only when every pick wins', async () => {
  const { user, end } = setup(), a = await user('Ann11'), b = await user('Bob22');
  const P = legs => ({ legs: legs.map(([k, side]) => ({ k, side, m: 999 })), stake: 10, m: 999 });
  let r = await a('parlay', P([['g1', 'h'], ['g2', 'a'], ['b1', 'h']])); const t = r.bets[0];
  assert.equal(r.user.left, 40); assert.equal(t.legs.length, 3); assert.equal(t.m, Math.round(t.legs.reduce((x, l) => x * l.m, 1) * 100) / 100); assert.equal(t.lg, 'mix');
  await b('parlay', P([['g1', 'a'], ['g3', 'h']]));
  let done = end('g1', 20, 10); assert.deepEqual(done.map(x => x.st), ['lost']); // Bob is out right away, Ann still going
  assert.equal(end('g2', 3, 10).length, 0); done = end('b1', 99, 90); assert.equal(done[0].st, 'won'); assert.equal(done[0].pay, Math.round(10 * t.m * 100) / 100);
  r = await a('me'); assert.equal(r.user.total, Math.round((done[0].pay - 10) * 100) / 100); assert.equal((await b('me')).user.total, -10);
});
test('parlay: rules, ties and cancelling', async () => {
  const { user, end, T, H } = setup(), a = await user('Ann11'), leg = (k, side = 'h') => ({ k, side });
  const bad = async (legs, stake = 5) => (await a('parlay', { legs, stake })).error;
  assert.match(await bad([leg('g1')]), /at least 2/); assert.match(await bad([leg('g1'), leg('g1', 'a')]), /only once/); assert.match(await bad([leg('g1'), leg('zz')]), /not available/); assert.match(await bad([leg('g1'), leg('g2')], 51), /50 JB/); assert.match(await bad([leg('g1'), leg('nflp1')]), /already started/); assert.ok(await bad('x')); assert.ok(await bad([null, leg('g1')]));
  let r = await a('parlay', { legs: [leg('g1'), leg('g2')], stake: 5 }); r = await a('cancel', { id: r.bets[0].id }); assert.equal(r.user.left, 50);
  r = await a('parlay', { legs: [leg('g1'), leg('g2')], stake: 5 }); const m2 = r.bets[0].legs[1].m;
  T.now += 4 * H; assert.match((await a('cancel', { id: r.bets[0].id })).error, /locked/);
  end('g1', 17, 17); const d = end('g2', 30, 3); assert.equal(d[0].st, 'won'); assert.equal(d[0].m, m2); // tie drops out
  r = await a('parlay', { legs: [leg('g3'), leg('b1')], stake: 7 }); const before = r.user.left; end('g3', null, null, 'off'); end('b1', null, null, 'off'); assert.equal((await a('me')).user.left, before + 7);
});
test('group standings: all-time or from when the group starts', async () => {
  const { user, end, T, H, db } = setup(), a = await user('Ann11'), b = await user('Bob22');
  await a('bet', { k: 'g1', side: 'h', stake: 10 }); T.now += 3.5 * H; end('g1', 20, 10); T.now += H;
  let r = await a('club', { name: 'Old', from: 'all', lg: 'nfl', icon: '🔥', color: 'red' }); const all = r.groups[0]; assert.deepEqual([all.icon, all.color, all.lg, all.base, all.own], ['🔥', 'red', 'nfl', 0, 1]);
  r = await a('club', { name: 'New', from: 'now', icon: '<img>', color: 'x' }); const now = r.groups[1]; assert.equal(now.base, T.now); assert.equal(now.icon, '🏆'); assert.equal(now.color, 'ink');
  const v = async (id, span = 'all') => (await a('board', { id, span })).rows.find(x => x.me).v;
  assert.ok(await v(all.id) > 0); assert.equal(await v(now.id), 0); assert.equal(await v(now.id, 'week'), 0); assert.equal((await a('board', { id: now.id })).picks.length, 0);
  r = await b('enter', { code: now.code }); assert.equal(r.groups[0].own, 0); assert.match((await b('edit', { id: now.id, name: 'Mine' })).error, /runs the group/);
  await b('parlay', { legs: [{ k: 'g2', side: 'h' }, { k: 'g3', side: 'h' }], stake: 10 }); T.now += 2 * H;
  const p = (await a('board', { id: now.id })).picks[0]; assert.deepEqual([p.legs.map(l => l.pick), p.more, p.vs], [['Lions'], 1, '']); // the later pick stays hidden
  end('g2', 9, 20); assert.equal((await a('board', { id: now.id })).rows.find(x => !x.me).v, -10);
  r = await a('edit', { id: now.id, name: 'Newer', from: 'all', lg: 'all', icon: '🐐', color: 'blue' }); assert.equal(r.groups[1].name, 'Newer'); assert.ok(await v(now.id) > 0);
  r = await a('edit', { id: now.id, name: 'Newer', from: 'now', lg: 'all' }); assert.equal(await v(now.id), 0); r = await a('edit', { id: now.id, name: 'Newest', from: 'keep', lg: 'all' }); assert.equal(r.groups[1].base, T.now);
  await a('leave', { id: now.id }); assert.equal((await b('me')).groups[0].own, 1); // the next member takes over
  await b('remove', {}); assert.equal(db.prepare('SELECT COUNT(*) c FROM legs').get().c, 0);
});
test('JB carry over: 50 more each Monday on top of what is left and won', async () => {
  const { user, end, T, H } = setup(), a = await user('Ann11'); const W = 7 * 864e5;
  let r = await a('bet', { k: 'g1', side: 'h', stake: 20 }); const win = Math.round(20 * r.bets[0].m * 100) / 100; assert.equal(r.user.left, 30);
  r = await a('parlay', { legs: [{ k: 'g2', side: 'h' }, { k: 'g3', side: 'h' }], stake: 5 });
  T.now += 12 * H; end('g1', 20, 10); end('g2', 1, 9); r = await a('me'); assert.equal(r.user.left, Math.round((25 + win) * 100) / 100);
  T.now = Date.parse('2026-12-28T05:59:00Z'); assert.equal((await a('me')).user.left, r.user.left); // Sunday 11:59 PM in Chicago
  T.now += 2 * 6e4; r = await a('me'); assert.equal(r.user.left, Math.round((75 + win) * 100) / 100); assert.equal(r.user.week, 0); assert.equal(r.user.total, Math.round((win - 25) * 100) / 100);
  T.now += 2 * W; assert.equal((await a('me')).user.left, Math.round((175 + win) * 100) / 100);
  T.now += 12 * W; assert.equal((await a('me')).user.left, Math.round((775 + win) * 100) / 100); // across the March clock change
  const h = (await a('history')).days; assert.equal(h.length, 2); assert.deepEqual(h.map(x => x.v), [-5, Math.round((win - 20) * 100) / 100]);
});
test('groups made before these options become all-time groups', async () => {
  const { db } = setup("CREATE TABLE clubs(id INTEGER PRIMARY KEY, name TEXT, code TEXT UNIQUE, lg TEXT, made INT); INSERT INTO clubs VALUES(1,'x','ABC','all',5);");
  assert.deepEqual({ ...db.prepare('SELECT icon,color,base FROM clubs').get() }, { icon: '🏆', color: 'ink', base: 0 });
});
