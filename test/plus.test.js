import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as jb from '../src/play.js';
import * as scores from '../src/scores.js';
import * as more from '../src/more.js';
import * as plus from '../src/plus.js';

// A small stand-in for Stripe that remembers what it was asked to make.
function fake() {
  const S = { calls: [], products: [], prices: [], hooks: [], subs: {}, sessions: {}, fail: 0, n: 0 };
  S.fetch = async (u, o) => {
    const url = new URL(u), p = url.pathname.replace('/v1/', ''), b = Object.fromEntries(new URLSearchParams(o.body || '')), m = o.method; S.calls.push([m, p, b, o.headers]);
    const ok = x => ({ ok: true, status: 200, json: async () => x }), no = (s, t) => ({ ok: false, status: s, json: async () => ({ error: { message: t } }) });
    if (S.fail) return no(S.fail, 'Invalid API Key provided');
    if (p === 'products') { if (m === 'GET') return ok({ data: S.products }); const x = { id: 'prod_' + ++S.n, metadata: { app: b['metadata[app]'] } }; S.products.push(x); return ok(x); }
    if (p === 'prices') { if (m === 'GET') return ok({ data: S.prices.filter(x => x.key === url.searchParams.get('lookup_keys[0]')).slice(-1) }); const x = { id: 'price_' + ++S.n, unit_amount: +b.unit_amount, currency: b.currency, key: b.lookup_key, interval: b['recurring[interval]'] }; S.prices.push(x); return ok(x); }
    if (p === 'webhook_endpoints') { if (m === 'GET') return ok({ data: S.hooks }); const x = { id: 'we_' + ++S.n, url: b.url, secret: 'whsec_' + S.n }; S.hooks.push(x); return ok(x); }
    if (p.startsWith('webhook_endpoints/')) { S.hooks = S.hooks.filter(h => h.id !== p.split('/')[1]); return ok({}); }
    if (p === 'billing_portal/configurations') return ok({ id: 'bpc_1', login_page: { enabled: true, url: 'https://billing.stripe.com/p/login/x' } });
    if (p === 'checkout/sessions') { const id = 'cs_test_' + String(++S.n).padStart(12, '0'); S.sessions[id] = { id, client_reference_id: b.client_reference_id, metadata: { uid: b['metadata[uid]'], made: b['metadata[made]'] }, url: 'https://checkout.stripe.com/' + id, price: b['line_items[0][price]'] }; return ok(S.sessions[id]); }
    if (p.startsWith('checkout/sessions/')) return ok(S.sessions[p.split('/')[2]]);
    if (p.startsWith('subscriptions/')) { const s = S.subs[p.split('/')[1]]; if (!s) return no(404, 'No such subscription'); if (m === 'DELETE') s.status = 'canceled'; return ok(s); }
    return no(400, 'unknown ' + p);
  };
  return S;
}
function setup(key = 'sk_test_abc', extra = {}) {
  const db = new DatabaseSync(':memory:'), M = new Map(), S = fake(), T = { now: Date.parse('2027-01-02T12:00:00Z') };
  const sql = { exec(q, ...a) { if (!a.length && q.includes(';')) { db.exec(q); return; } const r = db.prepare(q).all(...a); return { toArray: () => r, one: () => r[0], [Symbol.iterator]: () => r[Symbol.iterator]() }; } };
  scores.schema(sql); more.schema(sql); jb.schema(sql); jb.schema(sql);
  const kv = { get: async k => structuredClone(M.get(k)), put: async (k, v) => M.set(k, structuredClone(v)) }, env = { STRIPE_KEY: key, PLUS_MONTH: '2.99', PLUS_YEAR: '19.99', SITE: 'https://m.test', FETCH: S.fetch, ...extra };
  const user = async (name, path0 = 'join') => { let token; const p = async (path, body) => { const r = await jb.play({ sql, kv, env, now: T.now, path, body, token, ip: name }); if (r.cookie !== undefined) token = r.cookie; return r.data; }; const r = await p(path0, { name, symbols: ['star', 'moon', 'bolt'] }); assert.ok(!r.error, r.error); return p; };
  const pay = (sessionId, o = {}) => { const s = S.sessions[sessionId], id = 'sub_' + ++S.n; S.subs[id] = { id, customer: 'cus_1', status: 'active', livemode: key.startsWith('sk_live'), metadata: { ...s.metadata }, cancel_at_period_end: false, items: { data: [{ current_period_end: T.now / 1000 + 30 * 86400, price: { recurring: { interval: 'month' } } }] }, ...o }; s.subscription = id; return S.subs[id]; };
  const send = async (type, object, o = {}) => { const raw = JSON.stringify({ type, livemode: key.startsWith('sk_live'), data: { object }, ...o.ev }), t = Math.floor((o.t ?? T.now) / 1000), sec = o.secret ?? (await kv.get('plus:' + plus.keyMode(key))).secret; return plus.hook(sql, kv, env, raw, `t=${t},v1=${createHmac('sha256', sec).update(t + '.' + raw).digest('hex')}`, T.now); };
  return { db, sql, kv, env, S, T, user, pay, send, tick: () => plus.tick(sql, kv, env, T.now) };
}
const sid = r => r.url.split('/').pop();

test('no key: nothing about Plus is ever mentioned', async () => {
  const x = setup(''), a = await x.user('Ann11'); await x.tick();
  assert.equal((await a('me')).plus, undefined); assert.match((await a('plus', { act: 'buy' })).error, /not open/); assert.equal(x.S.calls.length, 0); assert.deepEqual(await plus.health(x.kv, x.env), { on: false });
  await a('remove', {}); assert.equal(x.db.prepare('SELECT COUNT(*) c FROM users').get().c, 0);
});
test('set up once, reuse it, and follow a price change', async () => {
  const x = setup(); await x.tick(); const n = x.S.calls.length; await x.tick(); assert.equal(x.S.calls.length, n);
  assert.deepEqual(x.S.prices.map(p => [p.unit_amount, p.interval]), [[299, 'month'], [1999, 'year']]); assert.equal(x.S.hooks[0].url, 'https://m.test/api/stripe');
  const s = await plus.sale(x.kv, x.env); assert.deepEqual(s, { month: 299, year: 1999, test: 1, mail: '' });
  x.env.PLUS_MONTH = '3.99'; assert.equal(await plus.sale(x.kv, x.env), null); await x.tick(); assert.equal((await plus.sale(x.kv, x.env)).month, 399); assert.equal(x.S.products.length, 1); assert.equal(x.S.hooks.length, 1);
  for (const c of x.S.calls) assert.equal(c[3].Authorization, 'Bearer sk_test_abc');
});
test('a bad key is reported, retried later, and sells nothing', async () => {
  const x = setup(); x.S.fail = 401; await x.tick(); assert.equal(await plus.sale(x.kv, x.env), null); assert.match((await plus.health(x.kv, x.env)).err, /Invalid API Key/);
  x.S.fail = 0; await x.tick(); assert.equal(await plus.sale(x.kv, x.env), null); x.T.now += 11 * 60e3; await x.tick(); assert.ok(await plus.sale(x.kv, x.env));
});
test('live sales stay shut until there is a support address', async () => {
  const x = setup('sk_live_abc'); await x.tick(); assert.equal(await plus.sale(x.kv, x.env), null); assert.match((await plus.health(x.kv, x.env)).err, /SUPPORT_EMAIL/); x.env.SUPPORT_EMAIL = 'help@m.test'; assert.equal((await plus.sale(x.kv, x.env)).test, 0);
});
test('buying: pay, come back, have Plus, and nobody else can claim it', async () => {
  const x = setup(); await x.tick(); const a = await x.user('Ann11'), b = await x.user('Bob22');
  const r = await a('plus', { act: 'buy', plan: 'year' }); assert.equal(x.S.sessions[sid(r)].price, x.S.prices[1].id); assert.match((await a('plus', { act: 'done', id: sid(r) })).error, /not finished/);
  x.pay(sid(r)); assert.match((await b('plus', { act: 'done', id: sid(r) })).error, /another account/); assert.match((await a('plus', { act: 'done', id: '../x' })).error, /not complete/);
  assert.equal((await a('me')).plus.has, 0); assert.deepEqual(await a('plus', { act: 'done', id: sid(r) }), { ok: true }); const p = (await a('me')).plus; assert.equal(p.has, 1); assert.equal(p.ending, 0); assert.equal((await b('me')).plus.has, 0);
  assert.match((await a('plus', { act: 'buy' })).error, /already/); assert.match((await a('plus', { act: 'manage' })).url, /billing\.stripe\.com/); assert.equal((await a('me')).user.left, 50); // Plus never adds JB
});
test('webhooks: signature, age, mode, order and the end of a subscription', async () => {
  const x = setup(); await x.tick(); const a = await x.user('Ann11'), s = x.pay(sid(await a('plus', { act: 'buy' }))), has = async () => (await a('me')).plus.has;
  assert.equal(await x.send('customer.subscription.created', s, { secret: 'whsec_wrong' }), 400); assert.equal(await x.send('customer.subscription.created', s, { t: x.T.now - 10 * 60e3 }), 400); assert.equal(await has(), 0);
  assert.equal(await x.send('customer.subscription.created', s, { ev: { livemode: true } }), 200); assert.equal(await has(), 0);
  assert.equal(await x.send('customer.subscription.created', s), 200); assert.equal(await has(), 1);
  s.cancel_at_period_end = true; await x.send('customer.subscription.updated', s); let p = (await a('me')).plus; assert.equal(p.has, 1); assert.equal(p.ending, 1);
  s.status = 'canceled'; await x.send('customer.subscription.updated', { ...s, status: 'active' }); assert.equal(await has(), 0); // an old copy of the event cannot bring it back
  const s2 = x.pay(sid(await a('plus', { act: 'buy' }))); await x.send('checkout.session.completed', { subscription: s2.id }); assert.equal(await has(), 1); await x.send('customer.subscription.deleted', s); assert.equal(await has(), 1); // the old one ending leaves the new one alone
});
test('a missed renewal is checked again, and an unpaid one ends', async () => {
  const x = setup(); await x.tick(); const a = await x.user('Ann11'), s = x.pay(sid(await a('plus', { act: 'buy' }))); await x.send('customer.subscription.created', s);
  x.T.now += 31 * 864e5; s.items.data[0].current_period_end += 30 * 86400; await x.tick(); assert.equal((await a('me')).plus.has, 1); assert.ok((await a('me')).plus.until > x.T.now);
  x.T.now += 30 * 864e5; s.status = 'past_due'; await x.send('customer.subscription.updated', s); assert.equal((await a('me')).plus.late, 1); x.T.now += 4 * 864e5; assert.equal((await a('me')).plus.has, 0);
});
test('deleting an account stops the payments first, and its number cannot inherit Plus', async () => {
  const x = setup(); await x.tick(); const a = await x.user('Ann11'), s = x.pay(sid(await a('plus', { act: 'buy' }))); await x.send('customer.subscription.created', s);
  x.S.fail = 500; assert.match((await a('remove', {})).error, /could not be stopped/); assert.ok((await a('me')).user); x.S.fail = 0; await a('remove', {}); assert.equal(s.status, 'canceled');
  x.T.now += 1000; const b = await x.user('Bob22'); assert.equal(x.db.prepare('SELECT id FROM users').get().id, 1); s.status = 'active'; await x.send('customer.subscription.updated', s); assert.equal((await b('me')).plus.has, 0);
});
test('test subscriptions do not count once real sales open; free passes do', async () => {
  const x = setup(); await x.tick(); const a = await x.user('Ann11'), b = await x.user('Bob22'), s = x.pay(sid(await a('plus', { act: 'buy' }))); await x.send('customer.subscription.created', s);
  Object.assign(x.env, { STRIPE_KEY: 'sk_live_z', SUPPORT_EMAIL: 'h@m.test', PLUS_FREE: 'bob22, x' }); await x.tick(); assert.equal((await a('me')).plus.has, 0); const p = (await b('me')).plus; assert.equal(p.has, 1); assert.equal(p.gift, 1);
  await a('remove', {}); assert.equal(x.db.prepare('SELECT COUNT(*) c FROM users').get().c, 1);
});
