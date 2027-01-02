// NFL and NBA games from BALLDONTLIE (free plan: 5 requests a minute, needs a key).
import { change, finished } from './rules.js';

const BASE = { nfl: 'nfl/v1/games', nba: 'v1/games' };
const SPORT = { nfl: 'football', nba: 'basketball' };
export const eastern = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms);
const season = (lg, now) => { const [y, m] = eastern(now).split('-').map(Number); return m < (lg === 'nfl' ? 4 : 8) ? y - 1 : y; };

// One feed row -> our own shape. `n` is how many quarters are over (99 = final).
export function read(lg, g) {
  const st = String(g.status || ''), ss = g.status_state || '', num = v => (v == null ? null : +v);
  const start = Date.parse(g.datetime || g.date) || 0;
  const off = /postponed|canceled|abandoned/.test(ss) || /postponed|cancel/i.test(st) || g.postponed === true;
  const fin = ss === 'final' || /^final/i.test(st);
  let period = +g.period || +(st.match(/([1-4])(?:st|nd|rd|th)/i)?.[1] || st.match(/\bQ([1-4])/i)?.[1] || 0);
  if (/\bOT|overtime/i.test(st)) period = Math.max(period, 5);
  if (!period) for (let q = 1; q <= 4; q++) if (g[`home_team_q${q}`] != null || g[`visitor_team_q${q}`] != null) period = q;
  const live = !fin && !off && (/in_progress|suspended/.test(ss) || (!ss && (period > 0 || /half/i.test(st))));
  const half = /half/i.test(st) || /half/i.test(g.time || ''), ended = /^end/i.test(st) || /^end/i.test(g.time || '');
  return { k: `${lg}:${g.id}`, lg, start, h: g.home_team?.full_name || '', a: g.visitor_team?.full_name || '', hs: num(g.home_team_score), as: num(g.visitor_team_score), state: off ? 'off' : fin ? 'post' : live ? 'in' : 'pre', per: live ? (half ? 2 : period) : 0, brk: live && (half || ended) ? 1 : 0, post: g.postseason ? 1 : 0 };
}
// Shape that rules.js understands.
export const asGame = r => ({ key: r.k, id: r.k, sport: SPORT[r.lg], league: r.lg, date: new Date(r.start).toISOString(), state: r.state === 'off' ? 'post' : r.state, completed: r.state !== 'off', name: r.brk ? (r.per === 2 ? 'STATUS_HALFTIME' : 'STATUS_END_PERIOD') : '', period: r.per, reg: 4, h: { id: '', n: r.h, sc: String(r.hs ?? 0), win: r.hs > r.as, sets: [] }, a: { id: '', n: r.a, sc: String(r.as ?? 0), win: r.as > r.hs, sets: [] } });

export const schema = sql => sql.exec(`CREATE TABLE IF NOT EXISTS games(k TEXT PRIMARY KEY, lg TEXT, start INT, h TEXT, a TEXT, hs INT, aws INT, state TEXT, per INT, brk INT, post INT, seen INT DEFAULT 0, was TEXT DEFAULT ''); CREATE INDEX IF NOT EXISTS g1 ON games(lg, start); CREATE INDEX IF NOT EXISTS g2 ON games(state, start);`);

export class Refused extends Error {}
async function get(env, lg, q) {
  const r = await fetch(`${env.BDL}${BASE[lg]}?per_page=100&${q}`, { headers: { Authorization: env.BDL_KEY }, signal: AbortSignal.timeout(20000) });
  if (r.status === 401 || r.status === 403) throw new Refused('The score key was not accepted');
  if (r.status === 429) throw new Error('Asked to slow down');
  if (!r.ok) throw new Error('Error ' + r.status);
  return r.json();
}
// Save rows; returns alerts for games that moved forward.
function store(sql, lg, rows) {
  const out = [];
  for (const x of rows) {
    const g = read(lg, x); if (!g.start || !g.h || !g.a) continue;
    const old = sql.exec('SELECT * FROM games WHERE k=?', g.k).toArray()[0];
    const G = asGame(g), n = finished(G), was = old?.was ? { s: old.was, n: old.seen } : null, c = change(G, was);
    if (c) out.push({ c, g: G, r: g });
    if (old && old.start === g.start && old.hs === g.hs && old.aws === g.as && old.state === g.state && old.per === g.per && old.brk === g.brk) continue;
    sql.exec('INSERT INTO games(k,lg,start,h,a,hs,aws,state,per,brk,post,seen,was) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(k) DO UPDATE SET start=excluded.start,hs=excluded.hs,aws=excluded.aws,state=excluded.state,per=excluded.per,brk=excluded.brk,seen=MAX(games.seen,excluded.seen),was=excluded.was', g.k, lg, g.start, g.h, g.a, g.hs, g.as, g.state, g.per, g.brk, g.post, n, g.state);
  }
  return out;
}
// Called every minute. At most three requests a minute, so the free limit is never reached.
export async function refresh(sql, kv, env, now) {
  const info = (await kv.get('src')) || {}, load = (await kv.get('load')) || {}, news = [];
  if (now < (info.pause || 0)) return { news, info };
  try {
    for (const lg of ['nfl', 'nba']) {
      const on = sql.exec("SELECT COUNT(*) c FROM games WHERE lg=? AND state IN('pre','in') AND start<? AND start>?", lg, now + 60e3, now - 7 * 3600e3).one().c;
      if (!on && now - (info[lg]?.at || 0) < 30 * 60e3) continue;
      const j = await get(env, lg, `dates[]=${eastern(now)}&dates[]=${eastern(now - 864e5)}`);
      news.push(...store(sql, lg, j.data || []));
      info[lg] = { at: now, live: sql.exec("SELECT COUNT(*) c FROM games WHERE lg=? AND state='in' AND start>?", lg, now - 864e5).one().c };
    }
    // The whole season, one page a minute, once a day: gives results for the odds and the coming week's games.
    const lg = ['nfl', 'nba'].find(l => load[l]?.cursor || now - (load[l]?.done || 0) > 20 * 3600e3);
    if (lg) {
      const c = load[lg]?.cursor, j = await get(env, lg, `seasons[]=${season(lg, now)}${lg === 'nba' ? `&end_date=${eastern(now + 9 * 864e5)}` : ''}${c ? `&cursor=${c}` : ''}`);
      store(sql, lg, j.data || []); const next = j.meta?.next_cursor;
      load[lg] = next ? { cursor: next, done: load[lg]?.done } : { done: now }; await kv.put('load', load);
    }
    info.err = ''; info.ok = now;
  } catch (e) { info.err = e.message; info.pause = now + (e instanceof Refused ? 30 : 2) * 60e3; }
  await kv.put('src', info);
  return { news, info };
}

const cdf = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - d : d; };
// Chance that the home team wins, from this season's points for and against plus home advantage.
export function chances(sql, lg, now) {
  const T = {}; let pts = 0, cnt = 0;
  for (const g of sql.exec("SELECT h,a,hs,aws FROM games WHERE lg=? AND state='post' AND start>? AND hs IS NOT NULL", lg, now - 250 * 864e5)) {
    for (const [t, f, a] of [[g.h, g.hs, g.aws], [g.a, g.aws, g.hs]]) { const x = (T[t] ??= { f: 0, a: 0, n: 0 }); x.f += f; x.a += a; x.n++; pts += f; cnt++; }
  }
  const avg = cnt ? pts / cnt : 0, r = (t, k) => { const x = T[t] || { f: 0, a: 0, n: 0 }; return (x[k] + avg * 3) / (x.n + 3); }, [adv, sd] = lg === 'nfl' ? [1.7, 13.3] : [2.3, 12.5];
  return (h, a) => { if (!cnt || !T[h] || !T[a]) return null; const m = (r(h, 'f') + r(a, 'a')) / 2 - (r(a, 'f') + r(h, 'a')) / 2 + adv; return Math.min(0.99, Math.max(0.01, Math.round(cdf(m / sd) * 100) / 100)); };
}
export const mult = p => Math.max(1.01, Math.round(100 / p) / 100);
