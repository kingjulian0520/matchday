// Games to pick from outside the NFL and NBA. Each source has its own small budget of requests and fails on its own.
//   Soccer: football-data.org (FD_KEY). Tennis, MMA and boxing: OddsPapi (OP_KEY, 250 requests a month).
//   Without OP_KEY boxing comes from Boxerbook, which has no key but often turns cloud servers away.
const H = 3600e3, D = 24 * H, day = ms => new Date(ms).toISOString().slice(0, 10);
const clip = p => Math.min(0.99, Math.max(0.01, Math.round(p * 100) / 100));

export const schema = sql => {
  const has = sql.exec('PRAGMA table_info(games)').toArray().map(c => c.name);
  // p: home chance, pd: draw chance (soccer), res: h, a or d once it is over, tbd: only the day is known, ln: competition
  for (const [c, t] of [['p', 'REAL'], ['pd', 'REAL'], ['res', 'TEXT'], ['tbd', 'INT DEFAULT 0'], ['ln', 'TEXT']]) if (!has.includes(c)) sql.exec(`ALTER TABLE games ADD COLUMN ${c} ${t}`);
  sql.exec('CREATE INDEX IF NOT EXISTS g3 ON games(lg, ln, start);');
};
async function get(u, headers = {}) {
  const r = await fetch(u, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20000) });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Not accepted (' + r.status + ')'), { wait: 6 * H });
  if (r.status === 429) throw Object.assign(new Error('Asked to slow down'), { wait: H });
  if (!r.ok) throw Object.assign(new Error('Error ' + r.status), { wait: H / 2 });
  return r.json();
}
function put(sql, g) {
  const o = sql.exec('SELECT start,hs,aws,state,p,res FROM games WHERE k=?', g.k).toArray()[0];
  if (o && ['post', 'off'].includes(o.state) && g.state === 'pre') return; // a finished game never reopens
  if (o && o.start === g.start && o.state === g.state && o.res === (g.res ?? null) && o.hs === (g.hs ?? null) && o.aws === (g.aws ?? null) && (g.p == null || o.p === g.p)) return;
  sql.exec('INSERT INTO games(k,lg,start,h,a,hs,aws,state,p,pd,res,tbd,ln) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(k) DO UPDATE SET start=excluded.start,h=excluded.h,a=excluded.a,hs=excluded.hs,aws=excluded.aws,state=excluded.state,p=COALESCE(excluded.p,games.p),pd=COALESCE(excluded.pd,games.pd),res=excluded.res,tbd=excluded.tbd',
    g.k, g.lg, g.start, g.h, g.a, g.hs ?? null, g.aws ?? null, g.state, g.p ?? null, g.pd ?? null, g.res ?? null, g.tbd ? 1 : 0, g.ln || '');
}

/* ---------- boxing ---------- */
export function boxing(j, now) {
  const out = [], list = (j?.events || []).flatMap(e => (e.bouts || []).map(b => [b, e])).concat((j?.bouts || []).map(b => [b, {}]));
  for (const [b, e] of list) {
    const id = b.id || String(b.url || '').match(/bouts\/(\d+)/)?.[1], date = String(b.start_utc || e.start_utc || b.date || e.date || ''), h = b.a?.name, a = b.b?.name; if (!id || !h || !a || !date) continue;
    const exact = date.includes('T'), start = Date.parse(exact ? date : date.slice(0, 10) + 'T00:00:00Z'), w = b.winner ?? b.result?.winner, p = b.forecast?.p_a; if (!start) continue;
    if (w != null) out.push({ k: 'boxing:' + id, lg: 'boxing', start, h, a, ln: 'Boxing', state: /^[ab]$/.test(w) ? 'post' : 'off', res: w === 'a' ? 'h' : w === 'b' ? 'a' : null, tbd: !exact });
    else if (p > 0 && p < 1 && start > now) out.push({ k: 'boxing:' + id, lg: 'boxing', start, h, a, ln: 'Boxing', state: 'pre', p: clip(p), tbd: !exact });
  }
  return out;
}

/* ---------- soccer: everything counts after 90 minutes plus stoppage time ---------- */
const COMPS = ['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'ELC', 'DED', 'PPL', 'BSA', 'WC', 'EC'];
export function soccer(j) {
  const out = [];
  for (const m of j?.matches || []) {
    const h = m.homeTeam?.shortName || m.homeTeam?.name, a = m.awayTeam?.shortName || m.awayTeam?.name, start = Date.parse(m.utcDate); if (!h || !a || !start) continue;
    const s = m.score || {}, t = s.duration && s.duration !== 'REGULAR' ? s.regularTime : s.fullTime, fin = /FINISHED|AWARDED/.test(m.status) && t?.home != null, off = /POSTPONED|CANCELLED/.test(m.status) || (m.status === 'AWARDED');
    out.push({ k: 'soccer:' + m.id, lg: 'soccer', start, h, a, ln: m.competition?.name || j.competition?.name || 'Soccer', hs: fin ? t.home : null, aws: fin ? t.away : null, state: off ? 'off' : fin ? 'post' : /IN_PLAY|PAUSED|SUSPENDED/.test(m.status) ? 'in' : 'pre', res: fin && !off ? (t.home > t.away ? 'h' : t.home < t.away ? 'a' : 'd') : null, tbd: m.status === 'SCHEDULED' });
  }
  return out;
}
// Win, draw and loss chances from each team's goals for and against in that competition, pulled toward average early in a season.
export function goals(rows) {
  const T = {}; let hg = 0, ag = 0, n = 0;
  for (const g of rows) { const add = (t, f, a) => { const x = (T[t] ??= { f: 0, a: 0, n: 0 }); x.f += f; x.a += a; x.n++; }; add(g.h, g.hs, g.aws); add(g.a, g.aws, g.hs); hg += g.hs; ag += g.aws; n++; }
  if (n < 10) { hg += 1.5 * 20; ag += 1.2 * 20; n += 20; }
  hg /= n; ag /= n; const avg = (hg + ag) / 2, r = (t, k) => { const x = T[t] || { f: 0, a: 0, n: 0 }; return (x[k] + avg * 5) / (x.n + 5) / avg; };
  const po = (l, k) => { let v = Math.exp(-l); for (let i = 1; i <= k; i++) v *= l / i; return v; };
  return (h, a) => { const x = hg * r(h, 'f') * r(a, 'a'), y = ag * r(a, 'f') * r(h, 'a'); let w = 0, d = 0; for (let i = 0; i < 11; i++) for (let k = 0; k < 11; k++) { const q = po(x, i) * po(y, k); if (i > k) w += q; else if (i === k) d += q; } return { p: clip(w), pd: clip(d), pa: clip(1 - w - d) }; };
}
function soccerOdds(sql, now) {
  const next = sql.exec("SELECT k,h,a,ln,p,pd FROM games WHERE lg='soccer' AND state='pre' AND start>? AND start<?", now, now + 9 * D).toArray(), f = {};
  for (const g of next) { f[g.ln] ??= goals(sql.exec("SELECT h,a,hs,aws FROM games WHERE lg='soccer' AND ln=? AND state='post' AND hs IS NOT NULL AND start>?", g.ln, now - 250 * D).toArray()); const o = f[g.ln](g.h, g.a); if (o.p !== g.p || o.pd !== g.pd) sql.exec('UPDATE games SET p=?,pd=? WHERE k=?', o.p, o.pd, g.k); }
}

/* ---------- tennis and MMA ---------- */
const OP = { tennis: 12, mma: 20, boxing: 21 }, TIER = [/^atp/i, /^wta/i, /slam|united cup|davis|billie/i, /challenger|125/i, /itf/i], tier = f => { const i = TIER.findIndex(r => r.test(f.categoryName || '') || r.test(f.tournamentName || '')); return i < 0 ? 9 : i; };
// Up to five tournaments (one odds request covers five), the biggest first. Doubles are left out.
export function choose(lg, list) {
  const T = {}; for (const f of list || []) { if (!f.participant1Name || !f.participant2Name || /\//.test(f.participant1Name + f.participant2Name) || !f.tournamentId) continue; (T[f.tournamentId] ??= []).push(f); }
  return Object.values(T).sort((a, b) => (lg === 'tennis' ? tier(a[0]) - tier(b[0]) : /ufc/i.test(b[0].tournamentName + b[0].categoryName) - /ufc/i.test(a[0].tournamentName + a[0].categoryName)) || b.length - a.length).slice(0, 5).map(v => ({ id: v[0].tournamentId, ln: v[0].tournamentName || '', games: Object.fromEntries(v.map(f => [f.fixtureId, [f.participant1Name, f.participant2Name]])) }));
}
export function prices(lg, list, tours, now) {
  const id = OP[lg] * 10 + 1, out = [];
  for (const f of Array.isArray(list) ? list : list?.fixtureId ? [list] : []) {
    const t = tours.find(t => t.games[f.fixtureId]), start = Date.parse(f.startTime); if (!t || !(start > now) || f.statusId) continue;
    const O = Object.values(f.bookmakerOdds || {})[0]?.markets?.[id]?.outcomes, o = i => { const x = O?.[i]?.players?.['0']; return x && x.active !== false && x.price > 1 ? 1 / x.price : 0; }, x = o(id), y = o(id + 1); if (!x || !y) continue;
    out.push({ k: `${lg}:${f.fixtureId}`, lg, start, h: t.games[f.fixtureId][0], a: t.games[f.fixtureId][1], ln: t.ln, state: 'pre', p: clip(x / (x + y)) });
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 40);
}
export function settled(lg, j) {
  const id = OP[lg] * 10 + 1, O = j?.markets?.[id]?.outcomes, r = i => O?.[i]?.players?.['0']?.result, x = r(id), y = r(id + 1);
  if (x === 'WIN' || y === 'LOSE') return { state: 'post', res: 'h' }; if (y === 'WIN' || x === 'LOSE') return { state: 'post', res: 'a' };
  return /CANCELLED|PUSH/.test(x || y || '') ? { state: 'off', res: null } : null;
}
async function op(sql, kv, env, s, now) {
  const mon = day(now).slice(0, 7); if (s.mon !== mon) { s.mon = mon; s.n = 0; } if (s.day !== day(now)) { s.day = day(now); s.today = 0; }
  if (s.n >= 235 || s.today >= 14) return;
  const call = (path, q) => { s.n++; s.today++; return get(`${env.OP}v4/${path}?${new URLSearchParams({ ...q, apiKey: env.OP_KEY })}`).catch(e => { if (e.message === 'Error 404') return null; throw e; }); }; // 404 means nothing is scheduled in that window
  // Results first, and only for matches somebody picked.
  const due = sql.exec("SELECT DISTINCT g.k,g.lg,g.start FROM games g WHERE g.lg IN('tennis','mma','boxing') AND g.k NOT GLOB 'boxing:[0-9]*' AND g.state='pre' AND g.start<? AND (EXISTS(SELECT 1 FROM bets b WHERE b.k=g.k AND b.st='open') OR EXISTS(SELECT 1 FROM legs l JOIN bets b ON b.id=l.bid WHERE l.k=g.k AND l.st='open' AND b.st='open')) ORDER BY g.start", now - 2.5 * H).toArray();
  s.tried ??= {}; for (const k in s.tried) if (s.tried[k] < now - 6 * D) delete s.tried[k];
  const g = due.find(x => now - (s.tried[x.k] || 0) > 3 * H);
  if (g) { s.tried[g.k] = now; const r = settled(g.lg, await call('settlements', { fixtureId: g.k.split(':')[1] })); if (r) sql.exec('UPDATE games SET state=?,res=? WHERE k=?', r.state, r.res, g.k); return; }
  for (const lg of ['tennis', 'mma', 'boxing']) {
    const x = (s[lg] ??= {});
    if (x.tours?.length) { const T = x.tours; x.tours = null; for (const r of prices(lg, await call('odds-by-tournaments', { tournamentIds: T.map(t => t.id).join(','), bookmaker: 'pinnacle' }), T, now)) put(sql, r); return; }
    if ((x.found === undefined || now - (x.at || 0) > (x.found ? 1 : 0.5) * (lg === 'tennis' ? D : 3 * D)) && s.n < 200) { x.at = now; x.found = 0; x.tours = choose(lg, await call('fixtures', { sportId: OP[lg], from: new Date(now).toISOString().slice(0, 19) + 'Z', to: new Date(now + (lg === 'tennis' ? 2 : 9) * D).toISOString().slice(0, 19) + 'Z', statusId: 0, hasOdds: true })); x.found = x.tours.reduce((n, t) => n + Object.keys(t.games).length, 0); return; }
  }
}

// Called every minute. Each source makes at most one request per call, and most minutes none.
export async function refresh(sql, kv, env, now) {
  const all = (await kv.get('more')) || {};
  const run = async (name, on, f) => { const s = (all[name] ??= {}); if (!on || now < (s.pause || 0)) return; try { await f(s); s.err = ''; } catch (e) { s.err = e.message; s.pause = now + (e.wait || H / 2); console.log(name, e.message); } };
  await run('boxing', env.BB, async s => {
    if (!env.OP_KEY && now - (s.sch || 0) > 8 * H) { const L = boxing(await get(env.BB + 'v1/schedule?when=30d'), now); s.sch = now; for (const g of L) put(sql, g); s.ok = now; return; }
    const open = sql.exec("SELECT COUNT(*) c FROM games WHERE lg='boxing' AND k GLOB 'boxing:[0-9]*' AND state='pre' AND start<? AND start>?", now, now - 5 * D).one().c;
    if (open && now - (s.res || 0) > 3 * H) { const L = boxing(await get(env.BB + 'v1/results?days=7'), now); s.res = now; for (const g of L) if (sql.exec('SELECT 1 FROM games WHERE k=?', g.k).toArray().length) put(sql, g); s.ok = now; }
  });
  await run('soccer', env.FD_KEY, async s => {
    const head = { 'X-Auth-Token': env.FD_KEY }, c = COMPS.find(c => now - (s[c] || 0) > D);
    const live = sql.exec("SELECT COUNT(*) c FROM games WHERE lg='soccer' AND state IN('pre','in') AND start<? AND start>?", now, now - 2 * D).one().c;
    if (live && now - (s.live || 0) > 10 * 60e3) { s.live = now; for (const g of soccer(await get(`${env.FD}v4/matches?dateFrom=${day(now - D)}&dateTo=${day(now + D)}`, head))) put(sql, g); s.ok = now; soccerOdds(sql, now); return; }
    if (!c) return; s[c] = now;
    try { for (const g of soccer(await get(`${env.FD}v4/competitions/${c}/matches`, head))) if (g.start > now - 250 * D && g.start < now + 9 * D) put(sql, g); s.ok = now; soccerOdds(sql, now); } catch (e) { if (e.message === 'Not accepted (401)' || /slow/.test(e.message)) { s[c] = 0; throw e; } }
  });
  await run('op', env.OP_KEY, async s => { await op(sql, kv, env, s, now); s.ok = now; });
  // Nothing came back four days after the start: call it off, so the JB are returned.
  sql.exec("UPDATE games SET state='off' WHERE state IN('pre','in') AND start<?", now - 4 * D);
  await kv.put('more', all); return all;
}
