// Accounts, friend groups and Jozzy Bucks (JB). JB are pretend: they cannot be bought, sold or cashed out.
import { chances, mult } from './scores.js';
import * as plus from './plus.js';

// A referral pays REFER once the friend places a first bet, for REF_WEEK friends in any 7 days. New accounts have a week to add a code.
export const REFER = 100, REF_WEEK = 5;
export const WEEKLY = 50, LEGS = 8, LGS = ['nfl', 'nba', 'soccer', 'tennis', 'mma', 'boxing'];
const SYMBOLS = ['star', 'bolt', 'heart', 'moon', 'crown'], enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
class Oops extends Error {}
const need = (ok, msg) => { if (!ok) throw new Oops(msg); };
// Weeks start on Monday, Chicago time.
export function week(now) { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(now) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }

export const ICONS = ['🏆', '🔥', '🐐', '👑', '⚡', '🎯', '💎', '🚀', '🦁', '🦈', '🏈', '🏀'], COLORS = ['ink', 'red', 'orange', 'green', 'teal', 'blue', 'purple', 'pink'];
export const schema = sql => { plus.schema(sql); sql.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, key TEXT UNIQUE, name TEXT, pin TEXT, salt TEXT, fails INT DEFAULT 0, lock INT DEFAULT 0, made INT, data TEXT DEFAULT '{}');
CREATE TABLE IF NOT EXISTS sessions(h TEXT PRIMARY KEY, uid INT, made INT);
CREATE TABLE IF NOT EXISTS clubs(id INTEGER PRIMARY KEY, name TEXT, code TEXT UNIQUE, lg TEXT, made INT);
CREATE TABLE IF NOT EXISTS members(gid INT, uid INT, PRIMARY KEY(gid, uid)); CREATE INDEX IF NOT EXISTS m1 ON members(uid);
CREATE TABLE IF NOT EXISTS bets(id INTEGER PRIMARY KEY, uid INT, wk TEXT, k TEXT, lg TEXT, side TEXT, pick TEXT, vs TEXT, start INT, stake INT, p REAL, m REAL, st TEXT DEFAULT 'open', pay REAL DEFAULT 0, made INT);
CREATE INDEX IF NOT EXISTS b1 ON bets(uid, wk); CREATE INDEX IF NOT EXISTS b2 ON bets(st, k);
CREATE TABLE IF NOT EXISTS legs(id INTEGER PRIMARY KEY, bid INT, k TEXT, lg TEXT, side TEXT, pick TEXT, vs TEXT, start INT, m REAL, st TEXT DEFAULT 'open');
CREATE INDEX IF NOT EXISTS l1 ON legs(bid);
CREATE TABLE IF NOT EXISTS refs(id INTEGER PRIMARY KEY, uid INT, fid INT, made INT, paid INT DEFAULT 0);
CREATE INDEX IF NOT EXISTS r1 ON refs(uid); CREATE INDEX IF NOT EXISTS r2 ON refs(fid);
CREATE TABLE IF NOT EXISTS joins(ip TEXT, day TEXT, n INT, PRIMARY KEY(ip, day));`);
  // base: 0 counts everyone's whole record, otherwise only games that start after that time count.
  if (!sql.exec('PRAGMA table_info(users)').toArray().some(c => c.name === 'hide')) sql.exec('ALTER TABLE users ADD COLUMN hide INT DEFAULT 0');
  const has = sql.exec('PRAGMA table_info(clubs)').toArray().map(c => c.name);
  for (const [c, t] of [['icon', "TEXT DEFAULT '🏆'"], ['color', "TEXT DEFAULT 'ink'"], ['base', 'INT DEFAULT 0']]) if (!has.includes(c)) sql.exec(`ALTER TABLE clubs ADD COLUMN ${c} ${t}`);
};

async function mac(kv, text) {
  let s = await kv.get('secret'); if (!s) { s = rnd(32); await kv.put('secret', s); }
  const k = await crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
const pinOf = a => { need(Array.isArray(a) && a.length === 3 && new Set(a).size === 3 && a.every(x => SYMBOLS.includes(x)), 'Pick 3 different symbols.'); return a.join('.'); };
const nameOf = s => { s = String(s ?? '').trim(); need(/^\p{L}{2,14}\d{2}$/u.test(s), 'Use your first name or a nickname, then 2 numbers. Like Sam27.'); return s; };
const r2 = x => Math.round(x * 100) / 100;

export async function play({ sql, kv, env = {}, now = Date.now(), path, body = {}, token, ip }) {
  const one = (q, ...a) => sql.exec(q, ...a).toArray()[0], all = (q, ...a) => sql.exec(q, ...a).toArray(), run = (q, ...a) => sql.exec(q, ...a);
  const wk = week(now), th = token ? await mac(kv, 's' + token) : '';
  const me = th ? one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE s.h=?', th) : null;
  const sold = await plus.mine(sql, kv, env, me, now), P = sold ? { plus: sold } : {};
  const signIn = async uid => { const t = rnd(32); run('INSERT INTO sessions VALUES(?,?,?)', await mac(kv, 's' + t), uid, now); return t; };
  // 50 JB for every week since the account was made (the first week counts), plus everything won, minus everything staked. Nothing expires.
  const left = uid => { const weeks = Math.round((Date.parse(wk) - Date.parse(week(one('SELECT made FROM users WHERE id=?', uid).made))) / 6048e5) + 1;
    return r2(WEEKLY * Math.max(1, weeks) + REFER * one('SELECT COUNT(*) c FROM refs WHERE uid=? AND paid>0', uid).c + one("SELECT COALESCE(SUM(pay-stake),0) v FROM bets WHERE uid=? AND st!='void'", uid).v); };
  const canRef = u => now - u.made < 7 * 864e5 && !one('SELECT 1 FROM refs WHERE fid=?', u.id);
  // The code is the friend's account name, so it is easy to say out loud.
  const referrer = (code, uid = 0) => { const u = one('SELECT id FROM users WHERE key=?', String(code).trim().toLowerCase()); need(u, 'Nobody has that referral code. Check it, or leave it blank.'); need(u.id !== uid, 'That is your own code.'); need(!uid || !one('SELECT 1 FROM refs WHERE uid=? AND fid=?', uid, u.id), 'You referred that friend, so they cannot refer you back.'); return u.id; };
  const payRef = fid => { const x = one('SELECT * FROM refs WHERE fid=? AND paid=0', fid); if (x && one('SELECT COUNT(*) c FROM refs WHERE uid=? AND paid>?', x.uid, now - 7 * 864e5).c < REF_WEEK) run('UPDATE refs SET paid=? WHERE id=?', now, x.id); };
  const profit = "COALESCE(SUM(CASE st WHEN 'won' THEN pay-stake WHEN 'lost' THEN -stake ELSE 0 END),0)";
  // Whoever has been in the group longest runs it: the person who made it, then the next in line if they leave.
  const legsOf = id => all('SELECT pick,vs,lg,start,m,st FROM legs WHERE bid=? ORDER BY start,id', id);
  const owner = '(SELECT uid FROM members WHERE gid=c.id ORDER BY rowid LIMIT 1)';
  const mine = () => { const u = one('SELECT * FROM users WHERE id=?', me.id);
    return { ...P, user: { name: u.name, hide: u.hide, left: left(u.id), week: r2(one(`SELECT ${profit} v FROM bets WHERE uid=? AND wk=?`, u.id, wk).v), total: r2(one(`SELECT ${profit} v FROM bets WHERE uid=?`, u.id).v), refs: one('SELECT COUNT(*) n, COALESCE(SUM(paid>0),0) paid FROM refs WHERE uid=?', u.id), canRef: canRef(u) }, data: JSON.parse(u.data),
      bets: all("SELECT b.id,b.k,b.lg,b.pick,b.vs,b.start,b.stake,b.m,b.st,b.pay,g.hs,g.aws,g.h FROM bets b LEFT JOIN games g ON g.k=b.k WHERE uid=? AND st!='void' ORDER BY (st='open') DESC, b.start DESC LIMIT 150", u.id).map(b => b.k === 'parlay' ? { ...b, legs: legsOf(b.id) } : b),
      groups: all(`SELECT c.id,c.name,c.code,c.lg,c.icon,c.color,c.base,(SELECT COUNT(*) FROM members WHERE gid=c.id) n,${owner}=m.uid own FROM clubs c JOIN members m ON m.gid=c.id WHERE m.uid=? ORDER BY c.id`, u.id) }; };
  const look = () => { const name = String(body.name ?? '').trim().slice(0, 24); need(name.length > 1, 'Give the group a name.'); return [name, LGS.includes(body.lg) ? body.lg : 'all', ICONS.includes(body.icon) ? body.icon : ICONS[0], COLORS.includes(body.color) ? body.color : COLORS[0]]; };
  try {
    if (path === 'me') return { data: me ? mine() : { user: null, ...P } };
    if (path === 'games') {
      const f = { nfl: chances(sql, 'nfl', now), nba: chances(sql, 'nba', now) };
      const L = all("SELECT k,lg,start,h,a,p,pd,tbd,ln FROM games WHERE state='pre' AND start>? AND start<? ORDER BY start", now, now + 8 * 864e5).map(({ p, pd, tbd, ln, ...g }) => {
        if (f[g.lg]) p = f[g.lg](g.h, g.a); if (p == null) return null; if (!f[g.lg]) g.ln = ln; if (tbd) g.tbd = 1;
        const pa = r2(1 - p - (pd || 0)); if (pd) { g.pd = pd; g.md = mult(pd); } return { ...g, p, mh: mult(p), ma: mult(Math.max(0.01, pa)) }; }).filter(Boolean), c = {};
      return { data: { games: L.filter(g => (c[g.lg] = (c[g.lg] || 0) + 1) <= 90) } };
    }
    // What an invite link shows before anybody joins
    if (path === 'peek') { const c = one('SELECT id,name,icon,color,(SELECT COUNT(*) FROM members WHERE gid=clubs.id) n FROM clubs WHERE code=?', String(body.code ?? '').trim().toUpperCase()); need(c, 'That group is gone, or the link is wrong.'); return { data: { ...c, inn: me && one('SELECT 1 FROM members WHERE gid=? AND uid=?', c.id, me.id) ? 1 : 0 } }; }
    if (path === 'join') {
      const name = nameOf(body.name), pin = pinOf(body.symbols), key = name.toLowerCase(), day = wk + Math.floor(now / 864e5), who = (await mac(kv, 'ip' + day + ip)).slice(0, 24);
      need((one('SELECT n FROM joins WHERE ip=? AND day=?', who, day)?.n || 0) < 10, 'Too many new accounts from here today. Try again tomorrow.');
      need(!one('SELECT 1 FROM users WHERE key=?', key), 'That name is taken. Try 2 different numbers, or sign in if it is yours.');
      const by = String(body.ref ?? '').trim() ? referrer(body.ref) : 0;
      run('DELETE FROM joins WHERE day!=?', day); run('INSERT INTO joins VALUES(?,?,1) ON CONFLICT DO UPDATE SET n=n+1', who, day);
      const salt = rnd(16), id = one('INSERT INTO users(key,name,pin,salt,made) VALUES(?,?,?,?,?) RETURNING id', key, name, await mac(kv, salt + pin), salt, now).id;
      if (by) run('INSERT INTO refs(uid,fid,made) VALUES(?,?,?)', by, id, now);
      return { data: { ok: true }, cookie: await signIn(id) };
    }
    if (path === 'login') {
      const u = one('SELECT * FROM users WHERE key=?', nameOf(body.name).toLowerCase()), pin = pinOf(body.symbols), day = wk + Math.floor(now / 864e5), who = 'L' + (await mac(kv, 'ip' + day + ip)).slice(0, 23), bad = 'That name and those symbols do not match.';
      need((one('SELECT n FROM joins WHERE ip=? AND day=?', who, day)?.n || 0) < 40, 'Too many wrong tries from here today. Try again tomorrow.');
      const miss = () => run('INSERT INTO joins VALUES(?,?,1) ON CONFLICT DO UPDATE SET n=n+1', who, day);
      if (!u) miss(); need(u, bad); need(now >= u.lock, `Too many tries. Wait ${Math.ceil((u.lock - now) / 60e3)} minutes, then try again.`);
      if ((await mac(kv, u.salt + pin)) !== u.pin) { miss(); const f = u.fails + 1; run('UPDATE users SET fails=?, lock=? WHERE id=?', f, f < 5 ? 0 : now + Math.min(2 ** (f - 5), 24) * 3600e3, u.id); need(false, f < 5 ? `${bad} ${5 - f} ${5 - f === 1 ? 'try' : 'tries'} left.` : 'Too many tries. This account is locked for a while.'); }
      run('UPDATE users SET fails=0, lock=0 WHERE id=?', u.id); run('DELETE FROM sessions WHERE uid=? AND made<?', u.id, now - 400 * 864e5); return { data: { ok: true }, cookie: await signIn(u.id) };
    }
    need(me, 'Sign in first.');
    if (path === 'out') { run('DELETE FROM sessions WHERE h=?', th); return { data: { ok: true }, cookie: '' }; }
    if (path === 'symbols') { const pin = pinOf(body.symbols), salt = rnd(16); run('UPDATE users SET pin=?, salt=? WHERE id=?', await mac(kv, salt + pin), salt, me.id); run('DELETE FROM sessions WHERE uid=? AND h!=?', me.id, th); return { data: { ok: true } }; }
    if (path === 'refer') { need(canRef(me), 'A referral code can only be added in your first week, and only once.'); run('INSERT INTO refs(uid,fid,made) VALUES(?,?,?)', referrer(body.code, me.id), me.id, now); if (one('SELECT 1 FROM bets WHERE uid=?', me.id)) payRef(me.id); return { data: mine() }; }
    // Row numbers can be used again, so a deleted friend is unlinked instead of left pointing at somebody new.
    if (path === 'remove') { try { await plus.stop(sql, env, me.id); } catch { need(false, 'Your Plus payments could not be stopped, so the account was kept. Try again in a minute.'); } run('DELETE FROM refs WHERE uid=? OR (fid=? AND paid=0)', me.id, me.id); run('UPDATE refs SET fid=0 WHERE fid=?', me.id); run('DELETE FROM legs WHERE bid IN (SELECT id FROM bets WHERE uid=?)', me.id); for (const t of ['sessions', 'members', 'bets']) run(`DELETE FROM ${t} WHERE uid=?`, me.id); run('DELETE FROM clubs WHERE id NOT IN (SELECT gid FROM members)'); run('DELETE FROM users WHERE id=?', me.id); return { data: { ok: true }, cookie: '' }; }
    if (path === 'sync') { const d = JSON.stringify({ prefs: body.prefs, teams: (body.teams || []).slice(0, 100), leagues: (body.leagues || []).slice(0, 50), tabs: (Array.isArray(body.tabs) ? body.tabs : []).filter(x => typeof x === 'string').slice(0, 8), tz: String(body.tz || '').slice(0, 40), look: body.look && typeof body.look === 'object' && JSON.stringify(body.look).length < 600 ? body.look : undefined }); need(d.length < 40000, 'Too many favorites to save.'); if (d !== me.data) run('UPDATE users SET data=? WHERE id=?', d, me.id); return { data: { ok: true } }; }
    if (path === 'plus') return { data: body.act === 'buy' ? await plus.buy(sql, kv, env, me, body.plan, now) : body.act === 'done' ? await plus.confirm(sql, env, me, body.id, now) : body.act === 'manage' ? await plus.portal(kv, env) : { error: 'Not found' } };
    // The server looks up the game and works out the odds itself, so a page cannot send its own.
    const pickOf = (k, side) => {
      const g = one('SELECT * FROM games WHERE k=?', String(k)), home = side === 'h', draw = side === 'd';
      need(g && (['h', 'a'].includes(side) || (draw && g.pd)), 'That game is not available.'); need(g.state === 'pre' && g.start > now, `${g.a} at ${g.h} has already started.`);
      const p = ['nfl', 'nba'].includes(g.lg) ? (odds[g.lg] ??= chances(sql, g.lg, now))(g.h, g.a) : g.p; need(p != null, 'No odds for that game yet.');
      const q = Math.max(0.01, r2(draw ? g.pd : home ? p : 1 - p - (g.pd || 0))); return { k: g.k, lg: g.lg, side, pick: draw ? 'Draw' : home ? g.h : g.a, vs: draw ? `${g.h} vs ${g.a}` : home ? g.a : g.h, start: g.start, p: q, m: mult(q) };
    }, odds = {};
    const stakeOf = () => { const n = Number(body.stake), l = left(me.id); need(Number.isInteger(n) && n >= 1, 'Bet a whole number of JB.'); need(n <= l, `You have ${l} JB.`); return n; };
    const place = (b, stake) => one('INSERT INTO bets(uid,wk,k,lg,side,pick,vs,start,stake,p,m,made) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id', me.id, wk, b.k, b.lg, b.side, b.pick, b.vs, b.start, stake, b.p, b.m, now).id;
    if (path === 'parlay') {
      const L = Array.isArray(body.legs) ? body.legs : []; need(L.length >= 2, 'A parlay needs at least 2 picks.'); need(L.length <= LEGS, `A parlay can have ${LEGS} picks at most.`);
      need(new Set(L.map(x => String(x?.k))).size === L.length, 'Pick each game only once.');
      const legs = L.map(x => pickOf(x?.k, x?.side)).sort((a, b) => a.start - b.start), stake = stakeOf(), lgs = new Set(legs.map(l => l.lg));
      const id = place({ k: 'parlay', lg: lgs.size === 1 ? legs[0].lg : 'mix', side: '', pick: `${legs.length}-pick parlay`, vs: legs.map(l => l.pick).join(', '), start: legs[0].start, p: legs.reduce((t, l) => t * l.p, 1), m: r2(legs.reduce((t, l) => t * l.m, 1)) }, stake);
      for (const l of legs) run('INSERT INTO legs(bid,k,lg,side,pick,vs,start,m) VALUES(?,?,?,?,?,?,?,?)', id, l.k, l.lg, l.side, l.pick, l.vs, l.start, l.m);
      payRef(me.id); return { data: mine() };
    }
    if (path === 'bet') {
      const b = pickOf(body.k, body.side), stake = stakeOf();
      need(!one("SELECT 1 FROM bets WHERE uid=? AND k=? AND st='open'", me.id, b.k), 'You already picked this game. Cancel that pick to change it.');
      place(b, stake); payRef(me.id);
      return { data: mine() };
    }
    if (path === 'cancel') { const b = one("SELECT b.*,g.state gs,g.start gt FROM bets b LEFT JOIN games g ON g.k=b.k WHERE b.id=? AND b.uid=? AND b.st='open'", Number(body.id) || 0, me.id); need(b, 'That pick is gone.');
      const early = b.k === 'parlay' ? !one("SELECT 1 FROM legs l LEFT JOIN games g ON g.k=l.k WHERE l.bid=? AND (l.start<=? OR g.k IS NULL OR g.start<=? OR g.state!='pre')", b.id, now, now) : b.start > now && (b.gt ?? 0) > now && b.gs === 'pre';
      need(early, b.k === 'parlay' ? 'The first game has started, so this parlay is locked.' : 'The game has started, so this pick is locked.'); run("UPDATE bets SET st='void' WHERE id=?", b.id); return { data: mine() }; }
    if (path === 'club') {
      const l = look(); need(one('SELECT COUNT(*) c FROM members WHERE uid=?', me.id).c < 10, 'You can be in 10 groups at most.');
      const code = [...crypto.getRandomValues(new Uint8Array(6))].map(x => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[x % 31]).join(''), id = one('INSERT INTO clubs(name,lg,icon,color,code,base,made) VALUES(?,?,?,?,?,?,?) RETURNING id', ...l, code, body.from === 'now' ? now : 0, now).id;
      run('INSERT INTO members VALUES(?,?)', id, me.id); return { data: mine() };
    }
    if (path === 'edit') {
      const c = one(`SELECT c.*,${owner} own FROM clubs c WHERE c.id=?`, Number(body.id) || 0); need(c && c.own === me.id, 'Only the person who runs the group can change it.');
      run('UPDATE clubs SET name=?,lg=?,icon=?,color=?,base=? WHERE id=?', ...look(), body.from === 'now' ? now : body.from === 'all' ? 0 : c.base, c.id); return { data: mine() };
    }
    if (path === 'enter') { const c = one('SELECT * FROM clubs WHERE code=?', String(body.code ?? '').trim().toUpperCase()); need(c, 'No group has that code.'); need(one('SELECT COUNT(*) c FROM members WHERE gid=?', c.id).c < 50, 'That group is full.'); need(one('SELECT COUNT(*) c FROM members WHERE uid=?', me.id).c < 10, 'You can be in 10 groups at most.'); run('INSERT OR IGNORE INTO members VALUES(?,?)', c.id, me.id); return { data: mine() }; }
    if (path === 'leave') { run('DELETE FROM members WHERE gid=? AND uid=?', Number(body.id) || 0, me.id); run('DELETE FROM clubs WHERE id NOT IN (SELECT gid FROM members)'); return { data: mine() }; }
    // Every finished pick with the day it was decided, for the calendar. A lost parlay counts on the day its first losing game was played.
    if (path === 'history') return { data: { days: all(`SELECT pick,vs,k,stake,m,st,CASE WHEN st='won' THEN pay-stake ELSE -stake END v,
      CASE WHEN k='parlay' THEN COALESCE((SELECT MIN(start) FROM legs WHERE bid=b.id AND st='lost'),(SELECT MAX(start) FROM legs WHERE bid=b.id AND st='won'),start) ELSE start END t
      FROM bets b WHERE uid=? AND st IN('won','lost') ORDER BY t DESC LIMIT 3000`, me.id).map(x => ({ ...x, v: r2(x.v) })) } };
    // Site-wide ranking by JB made, for everyone who has not hidden themselves.
    if (path === 'top') {
      const L = all(`SELECT u.id,u.name,${profit} v,SUM(st='won') w,SUM(st='lost') l FROM users u JOIN bets b ON b.uid=u.id WHERE b.st IN('won','lost') AND (u.hide=0 OR u.id=?)${body.span === 'all' ? '' : ` AND b.wk='${wk}'`} GROUP BY u.id ORDER BY v DESC, w DESC, u.name`, me.id).map(({ id, ...x }, i) => ({ n: i + 1, ...x, v: r2(x.v), me: id === me.id ? 1 : 0 }));
      const at = L.findIndex(x => x.me); return { data: { rows: at >= 25 ? [...L.slice(0, 25), L[at]] : L.slice(0, 25), total: L.length, hide: me.hide } };
    }
    if (path === 'hide') { run('UPDATE users SET hide=? WHERE id=?', body.on ? 1 : 0, me.id); return { data: mine() }; }
    if (path === 'board') {
      const id = Number(body.id) || 0, c = one(`SELECT c.*,${owner}=m.uid own FROM clubs c JOIN members m ON m.gid=c.id WHERE c.id=? AND m.uid=?`, id, me.id); need(c, 'You are not in that group.');
      const lg = c.lg !== 'all' ? c.lg : LGS.includes(body.lg) ? body.lg : '', cond = `b.uid=u.id AND b.start>=${Number(c.base) || 0}${lg ? ` AND b.lg='${lg}'` : ''}${body.span === 'all' ? '' : ` AND b.wk='${wk}'`}`;
      return { data: { club: { id: c.id, name: c.name, code: c.code, lg: c.lg, icon: c.icon, color: c.color, base: c.base, own: c.own }, rows: all(`SELECT u.name, u.id=? me, ${profit} v, COALESCE(SUM(st='won'),0) w, COALESCE(SUM(st='lost'),0) l, COALESCE(SUM(st='open'),0) o FROM members m JOIN users u ON u.id=m.uid LEFT JOIN bets b ON ${cond} WHERE m.gid=? GROUP BY u.id ORDER BY v DESC, w DESC, u.name`, me.id, id).map(x => ({ ...x, v: r2(x.v) })),
        // Friends' picks stay hidden until the game starts.
        picks: all(`SELECT u.name,b.id,b.k,b.pick,b.vs,b.stake,b.m,b.st,b.pay,b.start FROM bets b JOIN members m ON m.uid=b.uid JOIN users u ON u.id=b.uid WHERE m.gid=? AND b.st!='void' AND b.start<=? AND b.start>=${Number(c.base) || 0} ${lg ? `AND b.lg='${lg}'` : ''} ORDER BY b.start DESC LIMIT 30`, id, now).map(({ id: i, k, ...b }) => {
          if (k !== 'parlay') return b; const L = legsOf(i), seen = L.filter(l => l.start <= now); return { ...b, vs: '', legs: seen, more: L.length - seen.length }; }) } };
    }
    return { data: { error: 'Not found' } };
  } catch (e) { if (e instanceof Oops) return { data: { error: e.message } }; throw e; }
}
// Pay out picks on games that are over. Ties and called-off games give the JB back.
const result = g => { if (g.gs === 'off') return 'void'; const w = g.res || (g.hs == null || g.hs === g.aws ? '' : g.hs > g.aws ? 'h' : 'a'); return !w ? 'void' : w === g.side ? 'won' : 'lost'; };
export function settle(sql) {
  const done = [];
  for (const b of sql.exec("SELECT b.*,g.hs,g.aws,g.res,g.state gs FROM bets b JOIN games g ON g.k=b.k WHERE b.st='open' AND g.state IN('post','off')").toArray()) {
    const st = result(b), pay = st === 'won' ? r2(b.stake * b.m) : 0;
    sql.exec('UPDATE bets SET st=?, pay=? WHERE id=?', st, pay, b.id); done.push({ ...b, st, pay });
  }
  // Parlays: every pick has to win. A tied or called-off game drops out and the payout shrinks to match.
  for (const l of sql.exec("SELECT l.id,l.side,g.hs,g.aws,g.res,g.state gs FROM legs l JOIN bets b ON b.id=l.bid JOIN games g ON g.k=l.k WHERE b.st='open' AND l.st='open' AND g.state IN('post','off')").toArray()) sql.exec('UPDATE legs SET st=? WHERE id=?', result(l), l.id);
  for (const b of sql.exec("SELECT * FROM bets WHERE st='open' AND k='parlay'").toArray()) {
    const L = sql.exec('SELECT st,m FROM legs WHERE bid=?', b.id).toArray(), won = L.filter(l => l.st === 'won');
    const st = L.some(l => l.st === 'lost') ? 'lost' : L.some(l => l.st === 'open') ? '' : won.length ? 'won' : 'void'; if (!st) continue;
    const m = st === 'won' ? r2(won.reduce((t, l) => t * l.m, 1)) : b.m, pay = st === 'won' ? r2(b.stake * m) : 0;
    sql.exec('UPDATE bets SET st=?, pay=?, m=? WHERE id=?', st, pay, m, b.id); done.push({ ...b, st, pay, m });
  }
  return done;
}
export async function uidOf(sql, kv, token) { return token ? sql.exec('SELECT uid FROM sessions WHERE h=?', await mac(kv, 's' + token)).toArray()[0]?.uid : undefined; }
