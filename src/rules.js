// Decides when a game deserves an alert. No network code here, so it is easy to test.
const A = x => (Array.isArray(x) ? x : []);
const score = s => (s == null ? '' : typeof s === 'object' ? String(s.displayValue ?? s.value ?? '') : String(s));
const nth = n => ['', '1st', '2nd', '3rd'][n] || n + 'th';

function side(c) {
  const t = c?.team || {}, a = c?.athlete || {};
  return { id: String(t.id || a.id || c?.id || ''), n: t.shortDisplayName || t.displayName || a.displayName || 'TBD', sc: score(c?.score), win: c?.winner === true, sets: A(c?.linescores) };
}

// One feed answer -> a flat list of games, matches or fights.
export function games(sport, league, json) {
  const out = [];
  for (const e of A(json?.events)) {
    const comps = sport === 'tennis' && A(e.groupings).length ? e.groupings.flatMap(g => A(g.competitions)) : sport === 'tennis' || sport === 'mma' ? A(e.competitions) : A(e.competitions).slice(0, 1);
    for (const c of comps) {
      const st = c.status || e.status || {}, ty = st.type || {}, k = A(c.competitors);
      const h = side(k.find(x => x.homeAway === 'home') || k[0]), a = side(k.find(x => x.homeAway === 'away') || k[1]);
      out.push({ key: `${sport}:${sport === 'tennis' || sport === 'mma' ? c.id : e.id}`, id: String(sport === 'tennis' || sport === 'mma' ? c.id : e.id), sport, league, event: e.name || '', eventId: String(e.id), date: c.date || e.date, state: ty.state || 'pre', completed: ty.completed !== false, name: ty.name || '', detail: ty.shortDetail || ty.detail || '', period: +st.period || 0, clock: st.displayClock || '', reg: +c.format?.regulation?.periods || 0, h, a });
    }
  }
  return out;
}

// How many periods (quarters, halves, sets) are finished. 99 means the whole thing is over.
export function finished(g) {
  if (g.state === 'post') return g.completed ? 99 : 0;
  if (g.state !== 'in') return 0;
  if (g.sport === 'mma') return 0;
  if (g.sport === 'tennis') return Math.max(g.h.sets.filter(s => s.winner).length + g.a.sets.filter(s => s.winner).length, 0);
  const p = g.period;
  return /END_PERIOD|HALFTIME|END_OF_REGULATION/.test(g.name) ? p : Math.max(p - 1, 0);
}

const line = g => `${g.h.n} ${g.h.sc}, ${g.a.n} ${g.a.sc}`;
const setLine = g => g.h.sets.map((s, i) => `${score(s)}-${score(g.a.sets[i])}`).join(', ');

// Compares a game with what we saw last time. Returns { title, body } or null.
export function change(g, was) {
  if (!was) return null; // first time we see it: remember it quietly
  const n = finished(g);
  if (n === 99 && was.n !== 99) {
    const w = g.h.win ? g.h : g.a.win ? g.a : null, l = w === g.h ? g.a : g.h;
    if (g.sport === 'mma') return { kind: 'end', title: 'Fight over', body: w ? `${w.n} beat ${l.n}${g.period ? `, round ${g.period}` : ''}${g.clock && g.period ? ` (${g.clock})` : ''}` : `${g.h.n} vs ${g.a.n}: no winner` };
    if (g.sport === 'tennis') return { kind: 'end', title: 'Match over', body: w ? `${w.n} beat ${l.n}: ${setLine(g)}` : `${g.h.n} vs ${g.a.n}: ${setLine(g)}` };
    return { kind: 'end', title: g.sport === 'soccer' ? 'Full time' : 'Final', body: line(g) };
  }
  if (n !== 99 && n > was.n) {
    if (g.sport === 'tennis') {
      const need = g.reg ? Math.floor(g.reg / 2) + 1 : 0, won = s => s.sets.filter(x => x.winner).length;
      if (need && Math.max(won(g.h), won(g.a)) >= need) return null; // match point just happened; "Match over" follows
      return { kind: 'period', title: `${nth(n)} set over`, body: `${g.h.n} vs ${g.a.n}: ${setLine(g)}` };
    }
    if (g.sport === 'soccer') return { kind: 'period', title: n === 1 ? 'Half time' : n === 2 ? 'Going to extra time' : n === 3 ? 'Extra time: half time' : 'Going to penalties', body: line(g) };
    const reg = g.reg || (/college/.test(g.league) && !/womens/.test(g.league) && g.sport === 'basketball' ? 2 : 4), tied = g.h.sc === g.a.sc;
    if (n >= reg && !tied) return null; // the "Final" alert is about to come
    const title = n >= reg ? 'Going to overtime' : n * 2 === reg ? 'Halftime' : `End of ${nth(n)} quarter`;
    return { kind: 'period', title, body: line(g) };
  }
  if (g.state === 'in' && was.s === 'pre') return { kind: 'start', title: 'Starting now', body: `${g.h.n} vs ${g.a.n}` };
  return null;
}

export const GROUP = { football: 'nfl', basketball: 'nba', soccer: 'soccer', tennis: 'tennis', mma: 'mma' };

// Does this phone want alerts about this game?
export function wants(p, g) {
  const m = p.mode?.[GROUP[g.sport]] || 'off';
  if (m === 'off') return false;
  if (m === 'all' && (g.sport !== 'basketball' || g.league === 'nba') && g.sport !== 'soccer') return true;
  return A(p.teams).some(t => t.sp === g.sport && ((t.id && (t.id === g.h.id || t.id === g.a.id)) || (t.n && (t.n === g.h.n || t.n === g.a.n)))) || A(p.leagues).includes(`${g.sport}|${g.league}`);
}
