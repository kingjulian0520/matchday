import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as jb from '../src/play.js';
import * as scores from '../src/scores.js';
import * as more from '../src/more.js';

// Same calls as Cloudflare's storage, on a normal in-memory database.
function setup(old) {
  const db = new DatabaseSync(':memory:'), kv = new Map();
  const sql = { exec(q, ...a) { if (!a.length && q.includes(';')) { db.exec(q); return; } const r = db.prepare(q).all(...a); return { toArray: () => r, one: () => r[0], [Symbol.iterator]: () => r[Symbol.iterator]() }; } };
  scores.schema(sql); if (old) db.exec(old); more.schema(sql); more.schema(sql); jb.schema(sql); jb.schema(sql);
  const T = { now: Date.parse('2026-12-25T15:00:00Z') }, H = 3600e3, teams = ['Bears', 'Packers', 'Lions', 'Jets', 'Bills', 'Rams'];
  const game = (k, h, a, start, hs = null, aws = null, state = 'pre', lg = 'nfl') => db.prepare('INSERT OR REPLACE INTO games(k,lg,start,h,a,hs,aws,state) VALUES(?,?,?,?,?,?,?,?)').run(k, lg, start, h, a, hs, aws, state);
  for (let i = 0; i < 30; i++) for (const lg of ['nfl', 'nba']) game(`${lg}p${i}`, teams[i % 6], teams[(i + 1 + (i % 4)) % 6], T.now - (i + 2) * 864e5, 20 + (i % 6) * 2, 21, 'post', lg);
  game('g1', 'Bears', 'Packers', T.now + 3 * H); game('g2', 'Lions', 'Jets', T.now + 6 * H); game('g3', 'Bills', 'Rams', T.now + 9 * H); game('b1', 'Bears', 'Jets', T.now + 7 * H, null, null, 'pre', 'nba');
  const end = (k, hs, aws, state = 'post') => { db.prepare('UPDATE games SET hs=?,aws=?,state=? WHERE k=?').run(hs, aws, state, k); return jb.settle(sql); };
  const user = async (name) => {
    let token; const p = async (path, body) => { const r = await jb.play({ sql, kv: { get: async k => kv.get(k), put: async (k, v) => kv.set(k, v) }, now: T.now, path, body, token, ip: name }); if (r.cookie !== undefined) token = r.cookie; return r.data; };
    const r = await p('join', { name, symbols: ['star', 'moon', 'bolt'] }); assert.ok(!r.error, r.error); return p;
  };
  return { T, H, db, sql, kv, end, user };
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

test('site leaderboard: this week, all time, and hiding', async () => {
  const { user, end, T, H } = setup(), a = await user('Ann11'), b = await user('Bob22'); await user('Cat33');
  await a('bet', { k: 'g1', side: 'h', stake: 10 }); await b('bet', { k: 'g1', side: 'a', stake: 30 }); T.now += 4 * H; end('g1', 20, 10);
  let r = await a('top', { span: 'week' }); assert.deepEqual(r.rows.map(x => [x.n, x.name, x.w, x.l, x.me]), [[1, 'Ann11', 1, 0, 1], [2, 'Bob22', 0, 1, 0]]); assert.equal(r.rows[1].v, -30);
  await b('hide', { on: 1 }); assert.equal((await a('top', { span: 'all' })).rows.length, 1); assert.equal((await b('top', { span: 'all' })).rows.length, 2); assert.ok(!('id' in r.rows[0]));
  T.now += 7 * 864e5; assert.equal((await a('top', { span: 'week' })).rows.length, 0); assert.equal((await a('top', { span: 'all' })).rows.length, 1);
});
test('other sports: draws, boxing, tennis, MMA, and refunds when no result ever comes', async () => {
  const { user, sql, kv, T, H, db } = setup(), a = await user('Ann11'), D = 864e5, now = T.now, iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z', log = [];
  const store = { get: async k => kv.get(k), put: async (k, v) => kv.set(k, structuredClone(v)) }, env = { BB: 'http://bb/', FD: 'http://fd/', FD_KEY: 'F', OP: 'http://op/', OP_KEY: 'O' };
  const m = (id, h, a2, t, hs, as, status = 'FINISHED', x = {}) => ({ id, utcDate: iso(t), status, homeTeam: { shortName: h }, awayTeam: { shortName: a2 }, competition: { name: 'Premier League' }, score: { duration: 'REGULAR', fullTime: { home: hs, away: as }, ...x } });
  let fin = false, box = false, ten = 'UNDECIDED';
  const past = Array.from({ length: 24 }, (_, i) => m(100 + i, ['City', 'Leeds', 'Villa'][i % 3], ['Leeds', 'Villa', 'City'][i % 3], now - (i + 2) * D, i % 3 ? 1 : 4, 1));
  const net = globalThis.fetch; globalThis.fetch = async (u, o) => { u = new URL(u); log.push(u.host + u.pathname); const J = x => new Response(JSON.stringify(x));
    if (u.host === 'bb') return u.pathname.includes('results') ? J({ bouts: box ? [{ id: 5, date: iso(now + D).slice(0, 10), a: { name: 'Al' }, b: { name: 'Bo' }, winner: 'b' }] : [] }) : J({ events: [{ date: iso(now + D).slice(0, 10), bouts: [{ id: 5, a: { name: 'Al' }, b: { name: 'Bo' }, forecast: { p_a: 0.6 } }, { id: 6, a: { name: 'No' }, b: { name: 'Odds' } }] }] });
    if (u.host === 'fd') { assert.equal(o.headers['X-Auth-Token'], 'F'); if (!/PL|v4\/matches/.test(u.pathname)) return new Response('{}', { status: 403 }); const up = [fin ? m(1, 'City', 'Leeds', now + 2 * H, 2, 2) : m(1, 'City', 'Leeds', now + 2 * H, null, null, 'TIMED'), fin ? m(2, 'Villa', 'City', now + 2 * H, 3, 1, 'FINISHED', { duration: 'PENALTY_SHOOTOUT', regularTime: { home: 1, away: 1 } }) : m(2, 'Villa', 'City', now + 2 * H, null, null, 'TIMED')]; return J({ matches: [...past, ...up] }); }
    assert.equal(u.searchParams.get('apiKey'), 'O'); const lg = { 12: 't', 20: 'm', 21: 'x' }[u.searchParams.get('sportId')], id = { t: 121, m: 201, x: 211 }[lg]; if (lg === 'x' || u.searchParams.get('tournamentIds') === '211') return J([]);
    if (u.pathname.endsWith('fixtures')) return J([{ fixtureId: lg + '1', tournamentId: id, tournamentName: lg === 't' ? 'ATP Doha' : 'UFC 330', categoryName: '', participant1Name: 'P One', participant2Name: 'P Two' }, { fixtureId: 'dd', tournamentId: id, participant1Name: 'A/B', participant2Name: 'C/D' }]);
    if (u.pathname.endsWith('tournaments')) { const t = u.searchParams.get('tournamentIds'), q = p => ({ players: { 0: { active: true, price: p } } }); return J([{ fixtureId: (t === '121' ? 't' : 'm') + '1', statusId: 0, startTime: iso(now + 3 * H), bookmakerOdds: { pinnacle: { markets: { [t]: { outcomes: { [t]: q(1.25), [+t + 1]: q(4) } } } } } }]); }
    return J({ markets: { 121: { outcomes: { 121: { players: { 0: { result: ten } } } } } } }); };
  try {
    const tick = async (n = 1, step = 6e4) => { let d = []; for (let i = 0; i < n; i++) { T.now += step; await more.refresh(sql, store, env, T.now); d.push(...jb.settle(sql)); } return d; };
    env.OP_KEY = ''; await tick(2); env.OP_KEY = 'O'; await tick(20); let L = (await a('games')).games; const G = lg => L.filter(g => g.lg === lg);
    assert.equal(G('boxing').length, 1); assert.equal(G('boxing')[0].mh, 1.67); assert.equal(G('boxing')[0].tbd, 1); assert.equal(G('soccer').length, 2); assert.equal(G('tennis')[0].p, 0.76); assert.equal(G('mma')[0].ln, 'UFC 330'); assert.equal(G('nfl').length, 3);
    const s = G('soccer').find(g => g.h === 'City'); assert.ok(s.p > s.pd && s.pd > 0 && s.md > 1 && s.ln === 'Premier League');
    assert.ok((await a('bet', { k: 'g1', side: 'd', stake: 1 })).error); // no draws in the NFL
    await a('bet', { k: s.k, side: 'd', stake: 5 }); await a('bet', { k: 'soccer:2', side: 'h', stake: 5 }); await a('bet', { k: 'boxing:5', side: 'a', stake: 5 }); await a('bet', { k: 'tennis:t1', side: 'h', stake: 5 }); await a('bet', { k: 'mma:m1', side: 'h', stake: 5 });
    let r = await a('me'); assert.equal(r.bets.find(b => b.pick === 'Draw').vs, 'City vs Leeds'); assert.equal(r.user.left, 25);
    fin = true; T.now += 5 * H; let d = await tick(3); assert.deepEqual(d.map(b => [b.k, b.st]).sort(), [['soccer:1', 'won'], ['soccer:2', 'lost']]); // penalties do not count, 90 minutes do
    ten = 'WIN'; T.now += 4 * H; d = await tick(4); assert.deepEqual(d.map(b => [b.k, b.st]), [['tennis:t1', 'won']]);
    box = true; T.now += 1.2 * D; d = await tick(4); assert.deepEqual(d.map(b => [b.k, b.st]), [['boxing:5', 'won']]);
    const before = (await a('me')).user.left; T.now += 4 * D; d = await tick(2); assert.deepEqual(d.map(b => [b.k, b.st]), [['mma:m1', 'void']]); assert.equal(Math.round(((await a('me')).user.left - before) * 100) / 100 % 50, 5);
    kv.set('more', {}); db.exec('DELETE FROM games'); log.length = 0; T.now = Date.parse('2027-02-01T00:00:00Z'); await tick(24 * 28, H); const o = log.filter(x => x.startsWith('op')).length; assert.ok(o < 150, 'OddsPapi requests in a month: ' + o); console.log('requests in 28 days', o, 'boxing a day', log.filter(x => x.startsWith('bb')).length / 28);
  } finally { globalThis.fetch = net; }
});

test('once a game starts, a bet on it cannot be cancelled, changed or added', async () => {
  const { T, H, db, user } = setup(), a = await user('Ann11'), lock = /started/, start = T.now + 3 * H;
  let r = await a('bet', { k: 'g1', side: 'h', stake: 10 }); const id = r.bets[0].id;
  r = await a('parlay', { legs: [{ k: 'g1', side: 'a' }, { k: 'g3', side: 'h' }], stake: 5 }); const pid = r.bets.find(b => b.k === 'parlay').id;
  const locked = async () => { for (const i of [id, pid]) assert.match((await a('cancel', { id: i })).error, lock); assert.equal((await a('me')).user.left, 35); };
  T.now = start; await locked(); // the exact start time counts as started
  assert.match((await a('bet', { k: 'g1', side: 'a', stake: 5 })).error, lock); assert.match((await a('parlay', { legs: [{ k: 'g1', side: 'h' }, { k: 'g3', side: 'h' }], stake: 5 })).error, lock);
  db.prepare("UPDATE games SET start=? WHERE k='g1'").run(start + 48 * H); await locked(); // moving the listed time afterwards does not unlock it
  T.now = start - H; db.prepare("UPDATE games SET start=?,state='in' WHERE k='g1'").run(start); await locked(); // started early
});

test('referrals pay once the friend bets, and cannot be farmed', async () => {
  const { T, H, user, sql, kv, db } = setup(), ann = await user('Ann11');
  const who = name => { let token; return async (path, body) => { const r = await jb.play({ sql, kv: { get: async k => kv.get(k), put: async (k, v) => kv.set(k, v) }, now: T.now, path, body, token, ip: name }); if (r.cookie !== undefined) token = r.cookie; return r.data; }; };
  const join = async (name, ref) => { const p = who(name); return [p, await p('join', { name, symbols: ['star', 'moon', 'bolt'], ref })]; }, left = async p => (await p('me')).user.left;
  assert.match((await join('Bad10', 'Nobody99'))[1].error, /Nobody has that/); assert.equal((await who('x')('me')).user, null);
  const [bob, ok] = await join('Bob22', ' ann11 '); assert.ok(ok.ok); assert.equal(await left(ann), 50); assert.deepEqual({ ...(await ann('me')).user.refs }, { n: 1, paid: 0 });
  await bob('bet', { k: 'g1', side: 'h', stake: 5 }); assert.equal(await left(ann), 150); await bob('bet', { k: 'g2', side: 'h', stake: 5 }); assert.equal(await left(ann), 150); // once only
  assert.equal(await left(bob), 40); const me = (await ann('me')).user; assert.equal(me.total, 0); assert.equal(me.week, 0); // a bonus is not winnings, so the leaderboard ignores it
  assert.match((await bob('refer', { code: 'Ann11' })).error, /only once/); assert.match((await ann('refer', { code: 'Ann11' })).error, /your own/); assert.match((await ann('refer', { code: 'Bob22' })).error, /refer you back/);
  const [cat] = await join('Cat33'); await cat('bet', { k: 'g1', side: 'a', stake: 1 }); assert.equal((await cat('refer', { code: 'ANN11' })).user.canRef, false); assert.equal(await left(ann), 250); // added after joining
  const [dan] = await join('Dan44'); T.now += 8 * 24 * H; assert.match((await dan('refer', { code: 'Ann11' })).error, /first week/); T.now -= 8 * 24 * H;
  for (const n of ['Eve51', 'Eve52', 'Eve53', 'Eve54']) { const [e] = await join(n, 'Ann11'); await e('bet', { k: 'g3', side: 'h', stake: 1 }); }
  assert.equal(await left(ann), 550); assert.deepEqual({ ...(await ann('me')).user.refs }, { n: 6, paid: 5 }); // five a week
  await bob('remove'); assert.equal(await left(ann), 550); const [neu] = await join('New77'); assert.equal((await neu('me')).user.canRef, true); // a reused row number is not linked to Ann
});

test('an invite link shows the group before joining', async () => {
  const { user } = setup(), a = await user('Ann11'), b = await user('Bob22'), g = (await a('club', { name: 'Boys', lg: 'all', icon: 'x', color: 'x' })).groups[0];
  let x = await b('peek', { code: g.code.toLowerCase() }); assert.deepEqual([x.name, x.n, x.inn], ['Boys', 1, 0]); await b('enter', { code: g.code }); assert.equal((await b('peek', { code: g.code })).inn, 1); assert.match((await b('peek', { code: 'ZZZZZZ' })).error, /gone/);
});
