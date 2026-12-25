import { DurableObject } from 'cloudflare:workers';
import { games, finished, change, wants, feeds } from './rules.js';
import { newKeys, send } from './push.js';

const MAX_PHONES = 5;
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const json = (x, status = 200) => Response.json(x, { status, headers: { 'cache-control': 'no-store' } });
const eastern = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms).replace(/-/g, '');

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (req.method !== 'GET' && req.headers.get('origin') !== u.origin) return json({ error: 'Wrong origin' }, 403);
    const s = env.ALERTS.get(env.ALERTS.idFromName('main'));
    try {
      if (u.pathname === '/api/status' && req.method === 'GET') return json(await s.status());
      if (req.method === 'POST') {
        const raw = await req.text();
        if (raw.length > 20000) return json({ error: 'Too much data' }, 413);
        const b = JSON.parse(raw);
        if (u.pathname === '/api/save') return json(await s.save(b.sub, b.prefs, u.origin));
        if (u.pathname === '/api/test') return json(await s.test(String(b.endpoint)));
        if (u.pathname === '/api/off') return json(await s.off(String(b.endpoint)));
      }
    } catch (e) { return json({ error: 'Bad request' }, 400); }
    return json({ error: 'Not found' }, 404);
  },
  async scheduled(event, env) { await env.ALERTS.get(env.ALERTS.idFromName('main')).tick(); }
};

export class Alerts extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.kv = ctx.storage; }
  async keys() { let k = await this.kv.get('keys'); if (!k) { k = await newKeys(); await this.kv.put('keys', k); } return k; }
  async phones() { return [...(await this.kv.list({ prefix: 'phone:' })).entries()]; }
  async status() { return { key: (await this.keys()).pub, last: (await this.kv.get('last')) || 0, feeds: (await this.kv.get('feeds')) || {}, blockedUntil: (await this.kv.get('blocked')) || 0 }; }

  async save(sub, p, origin) {
    const host = new URL(sub.endpoint);
    if (!(host.protocol === 'https:' && PUSH_HOSTS.test(host.hostname)) && !this.env.TEST_PUSH) return { error: 'This browser is not supported.' };
    const key = 'phone:' + sub.endpoint, old = await this.kv.get(key);
    if (!old && (await this.phones()).length >= MAX_PHONES) return { error: `Only ${MAX_PHONES} devices can get alerts. Turn one off first.` };
    const str = (x, n) => String(x ?? '').slice(0, n), pick = x => (['off', 'mine', 'all'].includes(x) ? x : 'off');
    const prefs = { start: !!p.start, mode: Object.fromEntries(['nfl', 'nba', 'soccer', 'tennis', 'mma'].map(k => [k, pick(p.mode?.[k])])), teams: (Array.isArray(p.teams) ? p.teams : []).slice(0, 100).map(t => ({ sp: str(t.sp, 20), lg: str(t.lg, 60), id: str(t.id, 20) })), leagues: (Array.isArray(p.leagues) ? p.leagues : []).slice(0, 50).map(l => str(l, 80)) };
    await this.kv.put(key, { sub: { endpoint: sub.endpoint, keys: { p256dh: str(sub.keys.p256dh, 200), auth: str(sub.keys.auth, 100) } }, prefs });
    await this.kv.put({ origin, wait: {} }); // check every feed again now that the choices changed
    return { ok: true, feeds: feeds([prefs]) };
  }
  async off(endpoint) { await this.kv.delete('phone:' + endpoint); return { ok: true }; }
  async test(endpoint) {
    const p = await this.kv.get('phone:' + endpoint);
    if (!p) return { error: 'This device is not signed up yet.' };
    return { ok: await this.push(p, { title: 'Matchday alerts are working', body: 'You will hear from me when a quarter, half, set or fight ends.', url: '/#alerts' }) };
  }
  async push(phone, msg) {
    try {
      const r = await send(phone.sub, msg, await this.keys(), (await this.kv.get('origin')) || 'https://example.com');
      if (r.status === 404 || r.status === 410) await this.kv.delete('phone:' + phone.sub.endpoint); // alerts were removed on the phone
      return r.ok;
    } catch { return false; }
  }

  async tick(now = Date.now()) {
    const phones = (await this.phones()).map(x => x[1]);
    if (!phones.length || now < ((await this.kv.get('blocked')) || 0)) return;
    const wait = (await this.kv.get('wait')) || {}, info = (await this.kv.get('feeds')) || {}, list = feeds(phones.map(p => p.prefs)), sent = new Set();
    for (const k of Object.keys(info)) if (!list.includes(k)) delete info[k];
    for (const f of list) {
      if (now < (wait[f] || 0)) continue;
      const [sport, league] = f.split('/');
      // Late games belong to the day before, so the "day" changes at 5 AM Eastern.
      const q = sport === 'mma' ? '' : `?limit=400&dates=${eastern(now - 5 * 3600e3)}${/college/.test(league) ? '&groups=50' : ''}`;
      let r;
      try { r = await fetch(`${this.env.FEED}${f}/scoreboard${q}`, { headers: { 'user-agent': 'matchday-alerts (personal use)' }, signal: AbortSignal.timeout(20000) }); } catch { info[f] = { ok: false, at: now, why: 'No answer' }; continue; }
      if (r.status === 403 || r.status === 429) { // the source said no: stop asking for an hour and say so
        info[f] = { ok: false, at: now, why: 'Refused (' + r.status + ')' };
        await this.kv.put({ blocked: now + 3600e3, feeds: info, last: now });
        if (now - ((await this.kv.get('told')) || 0) > 864e5) { await this.kv.put('told', now); for (const p of phones) await this.push(p, { title: 'Alerts are paused', body: 'The score source is refusing requests from the alert service.', url: '/#alerts' }); }
        return;
      }
      if (!r.ok) { info[f] = { ok: false, at: now, why: 'Error ' + r.status }; wait[f] = now + 5 * 60e3; continue; }
      let L; try { L = games(sport, league, await r.json()); } catch { info[f] = { ok: false, at: now, why: 'Unreadable answer' }; continue; }
      const was = (await this.kv.get('seen:' + f)) || {}, seen = {};
      for (const g of L) {
        const c = change(g, was[g.id]), n = finished(g);
        // Never go backwards, so a corrected feed cannot repeat an alert. Drop finished games after two days.
        if (new Date(g.date).getTime() > now - 2 * 864e5 || g.state === 'in') seen[g.id] = { s: g.state, n: Math.max(n, was[g.id]?.n || 0) };
        if (!c || sent.has(g.key)) continue;
        if (c.kind === 'start' && g.sport === 'mma' && L.some(x => x.eventId === g.eventId && x.id !== g.id && x.state !== 'pre')) continue; // one start alert per card
        let hit = false;
        for (const p of phones) if (wants(p.prefs, g) && (c.kind !== 'start' || p.prefs.start)) { hit = true; await this.push(p, { title: c.title, body: c.body, url: `/#game/${g.sport}/${g.league}/${g.id}`, tag: g.key }); }
        if (hit) sent.add(g.key);
      }
      if (JSON.stringify(seen) !== JSON.stringify(was)) await this.kv.put('seen:' + f, seen);
      const live = L.filter(g => g.state === 'in').length, next = Math.min(...L.filter(g => g.state === 'pre').map(g => new Date(g.date).getTime()).filter(t => t > now), Infinity);
      const late = L.some(g => g.state === 'pre' && new Date(g.date).getTime() <= now && new Date(g.date).getTime() > now - 3 * 3600e3);
      // While something is on, check every minute. Otherwise sleep until the next start, at most 30 minutes.
      wait[f] = live || late ? 0 : Math.min(next, now + 30 * 60e3);
      info[f] = { ok: true, at: now, live, games: L.length };
    }
    await this.kv.put({ wait, feeds: info, last: now });
  }
}
