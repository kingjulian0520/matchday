// Accounts, friend groups and Julian Bucks (JB). JB are pretend: they cannot be bought, sold or cashed out.
import { chances, mult } from './scores.js';

export const WEEKLY = 50;
const SYMBOLS = ['star', 'bolt', 'heart', 'moon', 'crown'], enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
class Oops extends Error {}
const need = (ok, msg) => { if (!ok) throw new Oops(msg); };
// Weeks start on Monday, Chicago time.
export function week(now) { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(now) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }

export const schema = sql => sql.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, key TEXT UNIQUE, name TEXT, pin TEXT, salt TEXT, fails INT DEFAULT 0, lock INT DEFAULT 0, made INT, data TEXT DEFAULT '{}');
CREATE TABLE IF NOT EXISTS sessions(h TEXT PRIMARY KEY, uid INT, made INT);
CREATE TABLE IF NOT EXISTS clubs(id INTEGER PRIMARY KEY, name TEXT, code TEXT UNIQUE, lg TEXT, made INT);
CREATE TABLE IF NOT EXISTS members(gid INT, uid INT, PRIMARY KEY(gid, uid));
CREATE TABLE IF NOT EXISTS bets(id INTEGER PRIMARY KEY, uid INT, wk TEXT, k TEXT, lg TEXT, side TEXT, pick TEXT, vs TEXT, start INT, stake INT, p REAL, m REAL, st TEXT DEFAULT 'open', pay REAL DEFAULT 0, made INT);
CREATE INDEX IF NOT EXISTS b1 ON bets(uid, wk); CREATE INDEX IF NOT EXISTS b2 ON bets(st, k);
CREATE TABLE IF NOT EXISTS joins(ip TEXT, day TEXT, n INT, PRIMARY KEY(ip, day));`);

async function mac(kv, text) {
  let s = await kv.get('secret'); if (!s) { s = rnd(32); await kv.put('secret', s); }
  const k = await crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
const pinOf = a => { need(Array.isArray(a) && a.length === 3 && new Set(a).size === 3 && a.every(x => SYMBOLS.includes(x)), 'Pick 3 different symbols.'); return a.join('.'); };
const nameOf = s => { s = String(s ?? '').trim(); need(/^\p{L}{2,14}\d{2}$/u.test(s), 'Use your first name or a nickname, then 2 numbers. Like Sam27.'); return s; };
const r2 = x => Math.round(x * 100) / 100;

export async function play({ sql, kv, now = Date.now(), path, body = {}, token, ip }) {
  const one = (q, ...a) => sql.exec(q, ...a).toArray()[0], all = (q, ...a) => sql.exec(q, ...a).toArray(), run = (q, ...a) => sql.exec(q, ...a);
  const wk = week(now), th = token ? await mac(kv, 's' + token) : '';
  const me = th ? one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE s.h=?', th) : null;
  const signIn = async uid => { const t = rnd(32); run('INSERT INTO sessions VALUES(?,?,?)', await mac(kv, 's' + t), uid, now); return t; };
  const left = uid => WEEKLY - (one("SELECT SUM(stake) s FROM bets WHERE uid=? AND wk=? AND st!='void'", uid, wk).s || 0);
  const profit = "COALESCE(SUM(CASE st WHEN 'won' THEN pay-stake WHEN 'lost' THEN -stake ELSE 0 END),0)";
  const mine = () => { const u = one('SELECT * FROM users WHERE id=?', me.id);
    return { user: { name: u.name, left: left(u.id), week: r2(one(`SELECT ${profit} v FROM bets WHERE uid=? AND wk=?`, u.id, wk).v), total: r2(one(`SELECT ${profit} v FROM bets WHERE uid=?`, u.id).v) }, data: JSON.parse(u.data),
      bets: all("SELECT b.id,b.k,b.lg,b.pick,b.vs,b.start,b.stake,b.m,b.st,b.pay,g.hs,g.aws,g.h FROM bets b LEFT JOIN games g ON g.k=b.k WHERE uid=? AND st!='void' ORDER BY (st='open') DESC, b.start DESC LIMIT 40", u.id),
      groups: all('SELECT c.id,c.name,c.code,c.lg,(SELECT COUNT(*) FROM members WHERE gid=c.id) n FROM clubs c JOIN members m ON m.gid=c.id WHERE m.uid=? ORDER BY c.id', u.id) }; };
  try {
    if (path === 'me') return { data: me ? mine() : { user: null } };
    if (path === 'games') {
      const f = { nfl: chances(sql, 'nfl', now), nba: chances(sql, 'nba', now) };
      return { data: { games: all("SELECT k,lg,start,h,a FROM games WHERE state='pre' AND start>? AND start<? ORDER BY start", now, now + 7 * 864e5).map(g => { const p = f[g.lg](g.h, g.a); return p == null ? null : { ...g, p, mh: mult(p), ma: mult(r2(1 - p)) }; }).filter(Boolean) } };
    }
    if (path === 'join') {
      const name = nameOf(body.name), pin = pinOf(body.symbols), key = name.toLowerCase(), day = wk + Math.floor(now / 864e5), who = (await mac(kv, 'ip' + day + ip)).slice(0, 24);
      need((one('SELECT n FROM joins WHERE ip=? AND day=?', who, day)?.n || 0) < 10, 'Too many new accounts from here today. Try again tomorrow.');
      need(!one('SELECT 1 FROM users WHERE key=?', key), 'That name is taken. Try 2 different numbers, or sign in if it is yours.');
      run('DELETE FROM joins WHERE day!=?', day); run('INSERT INTO joins VALUES(?,?,1) ON CONFLICT DO UPDATE SET n=n+1', who, day);
      const salt = rnd(16), id = one('INSERT INTO users(key,name,pin,salt,made) VALUES(?,?,?,?,?) RETURNING id', key, name, await mac(kv, salt + pin), salt, now).id;
      return { data: { ok: true }, cookie: await signIn(id) };
    }
    if (path === 'login') {
      const u = one('SELECT * FROM users WHERE key=?', nameOf(body.name).toLowerCase()), pin = pinOf(body.symbols), bad = 'That name and those symbols do not match.';
      need(u, bad); need(now >= u.lock, `Too many tries. Wait ${Math.ceil((u.lock - now) / 60e3)} minutes, then try again.`);
      if ((await mac(kv, u.salt + pin)) !== u.pin) { const f = u.fails + 1; run('UPDATE users SET fails=?, lock=? WHERE id=?', f, f < 5 ? 0 : now + Math.min(2 ** (f - 5), 24) * 3600e3, u.id); need(false, f < 5 ? `${bad} ${5 - f} ${5 - f === 1 ? 'try' : 'tries'} left.` : 'Too many tries. This account is locked for a while.'); }
      run('UPDATE users SET fails=0, lock=0 WHERE id=?', u.id); return { data: { ok: true }, cookie: await signIn(u.id) };
    }
    need(me, 'Sign in first.');
    if (path === 'out') { run('DELETE FROM sessions WHERE h=?', th); return { data: { ok: true }, cookie: '' }; }
    if (path === 'symbols') { const pin = pinOf(body.symbols), salt = rnd(16); run('UPDATE users SET pin=?, salt=? WHERE id=?', await mac(kv, salt + pin), salt, me.id); run('DELETE FROM sessions WHERE uid=? AND h!=?', me.id, th); return { data: { ok: true } }; }
    if (path === 'remove') { for (const t of ['sessions', 'members', 'bets']) run(`DELETE FROM ${t} WHERE uid=?`, me.id); run('DELETE FROM users WHERE id=?', me.id); return { data: { ok: true }, cookie: '' }; }
    if (path === 'sync') { const d = JSON.stringify({ prefs: body.prefs, teams: (body.teams || []).slice(0, 100), leagues: (body.leagues || []).slice(0, 50) }); need(d.length < 40000, 'Too many favorites to save.'); if (d !== me.data) run('UPDATE users SET data=? WHERE id=?', d, me.id); return { data: { ok: true } }; }
    if (path === 'bet') {
      const g = one('SELECT * FROM games WHERE k=?', String(body.k)), stake = Number(body.stake), home = body.side === 'h';
      need(g && ['h', 'a'].includes(body.side), 'That game is not available.'); need(g.state === 'pre' && g.start > now, 'That game has already started.');
      need(Number.isInteger(stake) && stake >= 1, 'Bet a whole number of JB.'); need(stake <= left(me.id), `You have ${left(me.id)} JB left this week.`);
      need(!one("SELECT 1 FROM bets WHERE uid=? AND k=? AND st='open'", me.id, g.k), 'You already picked this game. Cancel that pick to change it.');
      const p = chances(sql, g.lg, now)(g.h, g.a); need(p != null, 'No odds for that game yet.'); const q = r2(home ? p : 1 - p);
      run('INSERT INTO bets(uid,wk,k,lg,side,pick,vs,start,stake,p,m,made) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', me.id, wk, g.k, g.lg, body.side, home ? g.h : g.a, home ? g.a : g.h, g.start, stake, q, mult(q), now);
      return { data: mine() };
    }
    if (path === 'cancel') { const b = one("SELECT b.*,g.state gs,g.start gt FROM bets b LEFT JOIN games g ON g.k=b.k WHERE b.id=? AND b.uid=? AND b.st='open'", Number(body.id) || 0, me.id); need(b, 'That pick is gone.'); need(b.start > now && (b.gt ?? 0) > now && b.gs === 'pre', 'The game has started, so this pick is locked.'); run("UPDATE bets SET st='void' WHERE id=?", b.id); return { data: mine() }; }
    if (path === 'club') {
      const name = String(body.name ?? '').trim().slice(0, 24), lg = ['nfl', 'nba'].includes(body.lg) ? body.lg : 'all'; need(name.length > 1, 'Give the group a name.'); need(one('SELECT COUNT(*) c FROM members WHERE uid=?', me.id).c < 10, 'You can be in 10 groups at most.');
      const code = [...crypto.getRandomValues(new Uint8Array(6))].map(x => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[x % 31]).join(''), id = one('INSERT INTO clubs(name,code,lg,made) VALUES(?,?,?,?) RETURNING id', name, code, lg, now).id;
      run('INSERT INTO members VALUES(?,?)', id, me.id); return { data: mine() };
    }
    if (path === 'enter') { const c = one('SELECT * FROM clubs WHERE code=?', String(body.code ?? '').trim().toUpperCase()); need(c, 'No group has that code.'); need(one('SELECT COUNT(*) c FROM members WHERE gid=?', c.id).c < 50, 'That group is full.'); need(one('SELECT COUNT(*) c FROM members WHERE uid=?', me.id).c < 10, 'You can be in 10 groups at most.'); run('INSERT OR IGNORE INTO members VALUES(?,?)', c.id, me.id); return { data: mine() }; }
    if (path === 'leave') { run('DELETE FROM members WHERE gid=? AND uid=?', Number(body.id) || 0, me.id); run('DELETE FROM clubs WHERE id NOT IN (SELECT gid FROM members)'); return { data: mine() }; }
    if (path === 'board') {
      const id = Number(body.id) || 0, c = one('SELECT c.* FROM clubs c JOIN members m ON m.gid=c.id WHERE c.id=? AND m.uid=?', id, me.id); need(c, 'You are not in that group.');
      const lg = c.lg !== 'all' ? c.lg : ['nfl', 'nba'].includes(body.lg) ? body.lg : '', cond = `b.uid=u.id${lg ? ` AND b.lg='${lg}'` : ''}${body.span === 'all' ? '' : ` AND b.wk='${wk}'`}`;
      return { data: { club: { id: c.id, name: c.name, code: c.code, lg: c.lg }, rows: all(`SELECT u.name, u.id=? me, ${profit} v, COALESCE(SUM(st='won'),0) w, COALESCE(SUM(st='lost'),0) l, COALESCE(SUM(st='open'),0) o FROM members m JOIN users u ON u.id=m.uid LEFT JOIN bets b ON ${cond} WHERE m.gid=? GROUP BY u.id ORDER BY v DESC, w DESC, u.name`, me.id, id).map(x => ({ ...x, v: r2(x.v) })),
        // Friends' picks stay hidden until the game starts.
        picks: all(`SELECT u.name,b.pick,b.vs,b.stake,b.m,b.st,b.pay,b.start FROM bets b JOIN members m ON m.uid=b.uid JOIN users u ON u.id=b.uid WHERE m.gid=? AND b.st!='void' AND b.start<=? ${lg ? `AND b.lg='${lg}'` : ''} ORDER BY b.start DESC LIMIT 30`, id, now) } };
    }
    return { data: { error: 'Not found' } };
  } catch (e) { if (e instanceof Oops) return { data: { error: e.message } }; throw e; }
}
// Pay out picks on games that are over. Ties and called-off games give the JB back.
export function settle(sql) {
  const done = [];
  for (const b of sql.exec("SELECT b.*,g.hs,g.aws,g.state gs FROM bets b JOIN games g ON g.k=b.k WHERE b.st='open' AND g.state IN('post','off')").toArray()) {
    const st = b.gs === 'off' || b.hs == null || b.hs === b.aws ? 'void' : (b.hs > b.aws) === (b.side === 'h') ? 'won' : 'lost', pay = st === 'won' ? r2(b.stake * b.m) : 0;
    sql.exec('UPDATE bets SET st=?, pay=? WHERE id=?', st, pay, b.id); done.push({ ...b, st, pay });
  }
  return done;
}
export async function uidOf(sql, kv, token) { return token ? sql.exec('SELECT uid FROM sessions WHERE h=?', await mac(kv, 's' + token)).toArray()[0]?.uid : undefined; }
