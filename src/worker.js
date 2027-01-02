import { DurableObject } from 'cloudflare:workers';
import { wants } from './rules.js';
import { newKeys, send } from './push.js';
import * as scores from './scores.js';
import * as jb from './play.js';
import * as more from './more.js';
import * as plus from './plus.js';

const MAX_PHONES = 60;
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const json = (x, status = 200, h = {}) => Response.json(x, { status, headers: { 'cache-control': 'no-store', ...h } });
const PLAY = ['me', 'games', 'join', 'login', 'out', 'symbols', 'remove', 'sync', 'bet', 'parlay', 'cancel', 'club', 'edit', 'enter', 'leave', 'board', 'history', 'top', 'hide', 'peek', 'refer', 'plus'];

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const path = u.pathname.slice(5), read = req.method === 'GET';
    // Stripe calls this one itself. It carries a signature instead of an origin.
    if (path === 'stripe') { if (read) return json({ error: 'Not found' }, 404); const raw = await req.text(); try { return new Response(null, { status: raw.length > 400000 ? 413 : await env.ALERTS.get(env.ALERTS.idFromName('main')).hook(raw, req.headers.get('stripe-signature') || '') }); } catch (e) { console.error(e); return new Response(null, { status: 500 }); } }
    if (!read && (req.method !== 'POST' || req.headers.get('origin') !== u.origin)) return json({ error: 'Wrong origin' }, 403);
    if (read && !['status', 'me', 'games'].includes(path)) return json({ error: 'Not found' }, 404);
    const s = env.ALERTS.get(env.ALERTS.idFromName('main')), token = (req.headers.get('cookie') || '').match(/(?:^|;\s*)mday=([0-9a-f]{64})/)?.[1] || '';
    try {
      const raw = read ? '{}' : await req.text();
      if (raw.length > 60000) return json({ error: 'Too much data' }, 413);
      const b = JSON.parse(raw);
      if (path === 'status') return json(await s.status());
      if (path === 'save') return json(await s.save(b.sub, b.prefs, u.origin, token));
      if (path === 'test') return json(await s.test(String(b.endpoint)));
      if (path === 'off') return json(await s.off(String(b.endpoint)));
      if (PLAY.includes(path)) {
        const r = await s.play(path, b, token, req.headers.get('cf-connecting-ip') || '');
        return json(r.data, 200, r.cookie == null ? {} : { 'set-cookie': `mday=${r.cookie}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${r.cookie ? 34560000 : 0}` });
      }
    } catch (e) { console.error(e); return json({ error: 'Something went wrong. Try again.' }, 400); }
    return json({ error: 'Not found' }, 404);
  },
  async scheduled(event, env) { await env.ALERTS.get(env.ALERTS.idFromName('main')).tick(); }
};

export class Alerts extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.kv = ctx.storage; this.sql = ctx.storage.sql; scores.schema(this.sql); more.schema(this.sql); jb.schema(this.sql); }
  async keys() { let k = await this.kv.get('keys'); if (!k) { k = await newKeys(); await this.kv.put('keys', k); } return k; }
  async phones() { return [...(await this.kv.list({ prefix: 'phone:' })).values()]; }
  async status() { const s = (await this.kv.get('src')) || {}; return { key: (await this.keys()).pub, last: (await this.kv.get('last')) || 0, connected: !!this.env.BDL_KEY, ok: s.ok || 0, err: s.err || '', nfl: s.nfl, nba: s.nba, more: Object.fromEntries(Object.entries((await this.kv.get('more')) || {}).map(([k, v]) => [k, { ok: v.ok || 0, err: v.err || '', used: v.n, ...(k === 'op' ? { found: Object.fromEntries(['tennis', 'mma', 'boxing'].map(x => [x, v[x]?.found])) } : {}) }])), keys: { soccer: !!this.env.FD_KEY, op: !!this.env.OP_KEY }, sports: this.sql.exec("SELECT lg,COUNT(*) c FROM games WHERE state='pre' AND start>? AND p IS NOT NULL GROUP BY lg", Date.now()).toArray(), plus: await plus.health(this.kv, this.env) }; }
  hook(raw, sig) { return plus.hook(this.sql, this.kv, this.env, raw, sig, Date.now()); }
  async play(path, body, token, ip) {
    // The list of games is the same for everyone and costs the most to work out, so it is kept for half a minute.
    if (path === 'games') { if (!this.list || Date.now() - this.list.t > 30e3) this.list = { t: Date.now(), r: await jb.play({ sql: this.sql, kv: this.kv, path }) }; return this.list.r; }
    const gone = path === 'remove' ? await jb.uidOf(this.sql, this.kv, token) : 0, r = await jb.play({ sql: this.sql, kv: this.kv, env: this.env, path, body, token, ip });
    if (gone && r.data.ok) for (const p of await this.phones()) if (p.uid === gone) { delete p.uid; await this.kv.put('phone:' + p.sub.endpoint, p); } // the number can be used again, so a phone must not keep it
    return r;
  }

  async save(sub, p, origin, token) {
    const host = new URL(sub.endpoint);
    if (!(host.protocol === 'https:' && PUSH_HOSTS.test(host.hostname)) && !this.env.TEST_PUSH) return { error: 'This browser is not supported.' };
    const key = 'phone:' + sub.endpoint, old = await this.kv.get(key);
    if (!old && (await this.phones()).length >= MAX_PHONES) return { error: 'Alerts are full right now.' };
    const str = (x, n) => String(x ?? '').slice(0, n), pick = x => (['off', 'mine', 'all'].includes(x) ? x : 'off'), arr = (x, n) => (Array.isArray(x) ? x : []).slice(0, n), now = Date.now();
    const prefs = { start: !!p.start, hour: p.hour !== false, mode: Object.fromEntries(['nfl', 'nba'].map(k => [k, pick(p.mode?.[k])])), teams: arr(p.teams, 100).map(t => ({ sp: str(t.sp, 20), lg: str(t.lg, 60), id: str(t.id, 20), n: str(t.n, 60) })), leagues: arr(p.leagues, 50).map(l => str(l, 80)) };
    // Start times of this person's favorite games, sent by their own phone, for the hour-before alert.
    const soon = arr(p.soon, 80).map(g => ({ k: str(g.k, 40), t: Number(g.t) || 0, text: str(g.text, 140), url: /^#game\/[\w./-]{1,80}$/.test(g.url) ? '/' + g.url : '/' })).filter(g => g.t > now && g.t < now + 15 * 864e5);
    await this.kv.put(key, { sub: { endpoint: sub.endpoint, keys: { p256dh: str(sub.keys.p256dh, 200), auth: str(sub.keys.auth, 100) } }, prefs, soon, told: arr(old?.told, 100), uid: await jb.uidOf(this.sql, this.kv, token) });
    await this.kv.put({ origin });
    return { ok: true };
  }
  async off(endpoint) { await this.kv.delete('phone:' + endpoint); return { ok: true }; }
  async test(endpoint) {
    const p = await this.kv.get('phone:' + endpoint);
    if (!p) return { error: 'This device is not signed up yet.' };
    return { ok: await this.push(p, { title: 'Matchday alerts are working', body: 'Your phone can get alerts from Matchday.', url: '/#alerts' }) };
  }
  async push(phone, msg) {
    try {
      const r = await send(phone.sub, msg, await this.keys(), (await this.kv.get('origin')) || 'https://example.com');
      if (r.status === 404 || r.status === 410) await this.kv.delete('phone:' + phone.sub.endpoint);
      return r.ok;
    } catch { return false; }
  }

  async tick(now = Date.now()) {
    const phones = await this.phones();
    // 1. One hour before a favorite plays
    for (const p of phones) {
      if (!p.prefs.hour) continue;
      const due = (p.soon || []).filter(g => g.t - now <= 60 * 60e3 && g.t - now > 20 * 60e3 && !(p.told || []).includes(g.k));
      if (!due.length) continue;
      p.told = [...(p.told || []), ...due.map(g => g.k)].slice(-100); await this.kv.put('phone:' + p.sub.endpoint, p);
      for (const g of due) await this.push(p, { title: `Starts in ${Math.round((g.t - now) / 60e3)} minutes`, body: g.text, url: g.url, tag: g.k });
    }
    // 2. NFL and NBA: quarters, finals and picks
    if (this.env.BDL_KEY) {
      const { news } = await scores.refresh(this.sql, this.kv, this.env, now);
      for (const { c, g } of news) for (const p of phones) if (wants(p.prefs, g) && (c.kind !== 'start' || p.prefs.start)) await this.push(p, { title: c.title, body: c.body, url: `/#scores/${g.sport}`, tag: g.key });
    }
    // 3. Other sports, then pay out every pick that is over
    await more.refresh(this.sql, this.kv, this.env, now);
    for (const b of jb.settle(this.sql)) for (const p of phones) if (p.uid === b.uid) await this.push(p, { title: b.st === 'won' ? `You won ${b.pay} JB` : b.st === 'lost' ? `You lost ${b.stake} JB` : `${b.stake} JB returned`, body: b.k === 'parlay' ? `${b.pick}: ${b.vs}` : `${b.pick} over ${b.vs}`, url: '/#profile', tag: 'bet' + b.id });
    await plus.tick(this.sql, this.kv, this.env, now);
    await this.kv.put('last', now);
  }
}
