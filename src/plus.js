// Matchday Plus: optional subscriptions through Stripe. Nothing here runs, and nothing on the site is locked, until STRIPE_KEY exists.
//   STRIPE_KEY     Cloudflare Secret. sk_test_... tries it out with fake cards, sk_live_... takes real money.
//   SUPPORT_EMAIL  Cloudflare variable. Shown to customers, and needed before live sales open.
//   PLUS_MONTH, PLUS_YEAR  prices in dollars. PLUS_FREE  account names that get Plus for nothing, split by commas.
// With the key in place the product, prices, webhook and billing page are made in Stripe by themselves.
// Plus never includes Jozzy Bucks: those cannot be bought.
const API = 'https://api.stripe.com/v1/', VER = '2026-12-16.endive', enc = new TextEncoder(), DAY = 864e5;
const EVENTS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed'];
export const keyMode = k => /^(sk|rk)_live_/.test(k || '') ? 'live' : /^(sk|rk)_test_/.test(k || '') ? 'test' : '';
const cents = v => Math.round(Number(v) * 100), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export const schema = sql => sql.exec('CREATE TABLE IF NOT EXISTS subs(uid INTEGER PRIMARY KEY, cus TEXT, sub TEXT, st TEXT, plan TEXT, until INT DEFAULT 0, ending INT DEFAULT 0, live INT DEFAULT 0, seen INT DEFAULT 0);');

// Stripe wants nested fields written as a[b][c]=d
export function form(o, pre = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(o)) { if (v == null) continue; const n = pre ? `${pre}[${k}]` : k; if (typeof v === 'object') form(v, n, out); else out.append(n, String(v)); }
  return out;
}
export async function stripe(env, method, path, body, idem) {
  const get = method === 'GET' && body, r = await (env.FETCH || fetch)(API + path + (get ? '?' + form(body) : ''), { method, signal: AbortSignal.timeout(20000), headers: { Authorization: 'Bearer ' + env.STRIPE_KEY, 'Stripe-Version': VER, ...(body && !get ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...(idem ? { 'Idempotency-Key': idem } : {}) }, body: body && !get ? form(body).toString() : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error?.message || 'Stripe answered ' + r.status), { status: r.status }); return j;
}

const site = env => (env.SITE || 'https://matchdaystat.org').replace(/\/$/, '');
const want = env => [keyMode(env.STRIPE_KEY), cents(env.PLUS_MONTH), cents(env.PLUS_YEAR), site(env), 1].join('|');
// Makes whatever is missing in Stripe. Safe to run again: it looks for its own things first.
export async function prepare(kv, env, now) {
  const mode = keyMode(env.STRIPE_KEY); if (!mode) return null;
  const at = 'plus:' + mode, c = (await kv.get(at)) || {}; if (c.done === want(env)) return c;
  if (now < (c.pause || 0)) return c;
  const call = (m, p, b, i) => stripe(env, m, p, b, i), save = () => kv.put(at, c);
  try {
    if (!(cents(env.PLUS_MONTH) >= 50) || !(cents(env.PLUS_YEAR) >= 50)) throw new Error('PLUS_MONTH and PLUS_YEAR must be at least 0.50');
    if (!c.product) { const L = await call('GET', 'products', { limit: 100, active: true }); c.product = (L.data || []).find(p => p.metadata?.app === 'matchday')?.id || (await call('POST', 'products', { name: 'Matchday Plus', description: 'Extra matchup and injury breakdowns on Matchday', metadata: { app: 'matchday' } })).id; await save(); }
    for (const [plan, v, interval] of [['month', cents(env.PLUS_MONTH), 'month'], ['year', cents(env.PLUS_YEAR), 'year']]) {
      if (c[plan]?.v === v) continue; const key = 'matchday_plus_' + plan, old = (await call('GET', 'prices', { lookup_keys: [key], active: true, limit: 1 })).data?.[0];
      c[plan] = { v, id: old && old.unit_amount === v && old.currency === 'usd' ? old.id : (await call('POST', 'prices', { product: c.product, currency: 'usd', unit_amount: v, recurring: { interval }, lookup_key: key, transfer_lookup_key: true })).id }; await save();
    }
    const url = site(env) + '/api/stripe';
    if (!c.secret || c.url !== url) { for (const h of (await call('GET', 'webhook_endpoints', { limit: 100 })).data || []) if (h.url === url) await call('DELETE', 'webhook_endpoints/' + h.id); const h = await call('POST', 'webhook_endpoints', { url, enabled_events: EVENTS, api_version: VER, description: 'Matchday Plus' }); c.secret = h.secret; c.url = url; await save(); }
    if (!c.portal) { const p = await call('POST', 'billing_portal/configurations', { business_profile: { headline: 'Matchday Plus', privacy_policy_url: site(env) + '/#privacy', terms_of_service_url: site(env) + '/#terms' }, default_return_url: site(env) + '/#profile', login_page: { enabled: true }, features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, customer_update: { enabled: true, allowed_updates: ['email'] }, subscription_cancel: { enabled: true, mode: 'at_period_end' } } }); c.portal = p.login_page?.url || ''; if (!c.portal) throw new Error('Stripe did not return a billing page'); }
    c.done = want(env); c.err = ''; c.pause = 0;
  } catch (e) { c.err = e.message; c.pause = now + 10 * 60e3; console.log('stripe', e.message); }
  await save(); return c;
}
// What the page needs to know. null means there is no Plus and everything is open.
export async function sale(kv, env) {
  const mode = keyMode(env.STRIPE_KEY), c = mode && (await kv.get('plus:' + mode)); if (!c || c.done !== want(env)) return null;
  if (mode === 'live' && !/^\S+@\S+\.\S+$/.test(env.SUPPORT_EMAIL || '')) return null;
  return { month: c.month.v, year: c.year.v, test: mode === 'test' ? 1 : 0, mail: env.SUPPORT_EMAIL || '' };
}
export async function health(kv, env) {
  if (!env.STRIPE_KEY) return { on: false }; const mode = keyMode(env.STRIPE_KEY); if (!mode) return { on: false, err: 'STRIPE_KEY should start with sk_test_ or sk_live_' };
  const c = (await kv.get('plus:' + mode)) || {}, s = await sale(kv, env); return { on: !!s, mode, err: c.err || (c.done === want(env) && !s ? 'Add SUPPORT_EMAIL to open live sales' : '') };
}

const GOOD = ['active', 'trialing', 'past_due'];
export const has = (row, now, live) => !!row && !!row.live === live && GOOD.includes(row.st) && row.until + 3 * DAY > now;
const rowOf = (sql, uid) => sql.exec('SELECT * FROM subs WHERE uid=?', uid).toArray()[0];
export async function mine(sql, kv, env, u, now) {
  const s = await sale(kv, env); if (!s) return null;
  const free = String(env.PLUS_FREE || '').toLowerCase().split(/[\s,]+/).includes(u?.key), r = u && rowOf(sql, u.id), ok = has(r, now, !s.test);
  return { ...s, has: free || ok ? 1 : 0, ...(free && !ok ? { gift: 1 } : {}), ...(ok ? { plan: r.plan, until: r.until, ending: r.ending, late: r.st === 'past_due' ? 1 : 0 } : {}) };
}
// Row numbers can be used again, so a subscription also carries the moment its account was made.
function write(sql, s, now) {
  const uid = Number(s.metadata?.uid) || 0, u = uid && sql.exec('SELECT id,made FROM users WHERE id=?', uid).toArray()[0]; if (!u || String(u.made) !== s.metadata.made) return 0;
  const it = s.items?.data?.[0], until = (it?.current_period_end || s.current_period_end || 0) * 1000, old = rowOf(sql, uid);
  if (old && old.sub !== s.id && !!old.live === s.livemode && GOOD.includes(old.st) && !GOOD.includes(s.status)) return uid; // an old, ended subscription must not switch off a newer one
  sql.exec('INSERT INTO subs(uid,cus,sub,st,plan,until,ending,live,seen) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET cus=excluded.cus,sub=excluded.sub,st=excluded.st,plan=excluded.plan,until=excluded.until,ending=excluded.ending,live=excluded.live,seen=excluded.seen',
    uid, typeof s.customer === 'string' ? s.customer : s.customer?.id || '', s.id, s.status, it?.price?.recurring?.interval || '', until, s.cancel_at_period_end || s.cancel_at ? 1 : 0, s.livemode ? 1 : 0, now);
  return uid;
}
const pull = async (sql, env, id, now) => write(sql, await stripe(env, 'GET', 'subscriptions/' + encodeURIComponent(id)), now);

export async function buy(sql, kv, env, u, plan, now) {
  const s = await sale(kv, env); if (!s) return { error: 'Matchday Plus is not open yet.' };
  const c = await kv.get('plus:' + (s.test ? 'test' : 'live')), r = rowOf(sql, u.id); if (has(r, now, !s.test)) return { error: 'You already have Plus.' };
  const meta = { uid: u.id, made: u.made }, j = await stripe(env, 'POST', 'checkout/sessions', { mode: 'subscription', line_items: [{ price: c[plan === 'year' ? 'year' : 'month'].id, quantity: 1 }], client_reference_id: u.id, ...(r?.cus && !!r.live === !s.test ? { customer: r.cus } : {}), subscription_data: { metadata: meta }, metadata: meta, allow_promotion_codes: true, success_url: site(env) + '/#plus/done/{CHECKOUT_SESSION_ID}', cancel_url: site(env) + '/#plus' });
  return { url: j.url };
}
// Right after paying, the page asks for this, so access does not wait for the webhook.
export async function confirm(sql, env, u, id, now) {
  if (!/^cs_[\w]{10,120}$/.test(id || '')) return { error: 'That payment link is not complete.' };
  const j = await stripe(env, 'GET', 'checkout/sessions/' + id); if (j.client_reference_id !== String(u.id) || j.metadata?.made !== String(u.made)) return { error: 'That payment belongs to another account.' };
  if (!j.subscription) return { error: 'That payment has not finished.' }; await pull(sql, env, typeof j.subscription === 'string' ? j.subscription : j.subscription.id, now); return { ok: true };
}
// The billing page asks for a code sent by email. Three symbols are too light a lock for somebody's card details.
export async function portal(kv, env) { const c = await kv.get('plus:' + keyMode(env.STRIPE_KEY)); return c?.portal ? { url: c.portal } : { error: 'The billing page is not ready.' }; }
// Deleting an account stops its payments first.
export async function stop(sql, env, uid) {
  const r = rowOf(sql, uid); if (!r) return; if (GOOD.includes(r.st) || ['incomplete', 'unpaid', 'paused'].includes(r.st)) { if (!!r.live !== (keyMode(env.STRIPE_KEY) === 'live')) { if (r.live) throw new Error('no key for this subscription'); } else try { await stripe(env, 'DELETE', 'subscriptions/' + r.sub); } catch (e) { if (e.status !== 404) throw e; } }
  sql.exec('DELETE FROM subs WHERE uid=?', uid);
}

export async function genuine(raw, header, secret, now) {
  const P = String(header || '').split(',').map(x => x.split('=')), t = Number(P.find(x => x[0] === 't')?.[1]), sigs = P.filter(x => x[0] === 'v1').map(x => x[1]); if (!t || !secret || Math.abs(now / 1000 - t) > 300) return false;
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), a = hex(await crypto.subtle.sign('HMAC', k, enc.encode(t + '.' + raw)));
  return sigs.some(b => { if (b?.length !== a.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; });
}
// Events can arrive late, twice or out of order, so each one only means "look this subscription up again".
export async function hook(sql, kv, env, raw, header, now) {
  const mode = keyMode(env.STRIPE_KEY), c = mode && (await kv.get('plus:' + mode)); if (!c?.secret || !(await genuine(raw, header, c.secret, now))) return 400;
  const e = JSON.parse(raw), o = e.data?.object || {}; if (!!e.livemode !== (mode === 'live')) return 200;
  const id = e.type === 'checkout.session.completed' ? o.subscription : /^customer\.subscription\./.test(e.type) ? o.id : ''; if (id) await pull(sql, env, typeof id === 'string' ? id : id.id, now); return 200;
}
// Once a minute: finish setting up if needed, and re-check one subscription whose period should have rolled over.
export async function tick(sql, kv, env, now) {
  const mode = keyMode(env.STRIPE_KEY); if (!mode) return; await prepare(kv, env, now);
  const r = sql.exec("SELECT * FROM subs WHERE live=? AND until<? AND seen<? AND st IN('active','trialing','past_due') LIMIT 1", mode === 'live' ? 1 : 0, now, now - 6 * 3600e3).toArray()[0];
  if (r) { sql.exec('UPDATE subs SET seen=? WHERE uid=?', now, r.uid); try { await pull(sql, env, r.sub, now); } catch (e) { if (e.status === 404) sql.exec("UPDATE subs SET st='canceled' WHERE uid=?", r.uid); } }
}
