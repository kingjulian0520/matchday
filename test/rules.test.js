import test from 'node:test';
import assert from 'node:assert/strict';
import { games, finished, change, wants, feeds } from '../src/rules.js';
const team = (id, sc, extra = {}) => ({ id, team: { id, shortDisplayName: 'T' + id }, score: String(sc), ...extra });
const ev = (state, period, name, h, a, extra = {}) => ({ events: [{ id: '1', date: '2026-12-25T18:00Z', competitions: [{ id: '1', status: { period, type: { state, name, completed: state === 'post' } }, competitors: [team('1', h, { homeAway: 'home', winner: state === 'post' && h > a }), team('2', a, { homeAway: 'away', winner: state === 'post' && a > h })], ...extra }] }] });
// Plays a list of snapshots and returns the alert titles, the way the worker does.
function play(sport, league, snaps) { let was, out = []; for (const j of snaps) { const g = games(sport, league, j)[0], c = change(g, was); if (c) out.push(c.title + ': ' + c.body); was = { s: g.state, n: Math.max(finished(g), was?.n || 0) }; } return out; }
const I = (p, h, a, n = 'STATUS_IN_PROGRESS') => ev('in', p, n, h, a);
test('NFL quarters, no double alert at the end', () => {
  assert.deepEqual(play('football', 'nfl', [ev('pre', 0, '', 0, 0), I(1, 0, 0), I(1, 7, 0), I(1, 7, 0, 'STATUS_END_PERIOD'), I(2, 7, 3), I(2, 7, 10, 'STATUS_HALFTIME'), I(3, 7, 10), I(4, 14, 10), I(4, 14, 10, 'STATUS_END_PERIOD'), ev('post', 4, 'STATUS_FINAL', 14, 10), ev('post', 4, 'STATUS_FINAL', 14, 10)]),
    ['Starting now: T1 vs T2', 'End of 1st quarter: T1 7, T2 0', 'Halftime: T1 7, T2 10', 'End of 3rd quarter: T1 14, T2 10', 'Final: T1 14, T2 10']);
});
test('NBA overtime, and a missed break is still reported', () => {
  assert.deepEqual(play('basketball', 'nba', [ev('pre', 0, '', 0, 0), I(1, 2, 0), I(2, 30, 28), I(4, 99, 99, 'STATUS_END_PERIOD'), I(5, 101, 99), ev('post', 5, 'F', 110, 108)]), ['Starting now: T1 vs T2', 'End of 1st quarter: T1 30, T2 28', 'Going to overtime: T1 99, T2 99', 'Final: T1 110, T2 108']);
});
test('soccer halves, extra time, postponed', () => {
  assert.deepEqual(play('soccer', 'all', [ev('pre', 0, '', 0, 0), I(1, 0, 0), I(1, 1, 0, 'STATUS_HALFTIME'), I(2, 1, 0), I(2, 1, 1), ev('post', 2, 'STATUS_FULL_TIME', 1, 1)]), ['Starting now: T1 vs T2', 'Half time: T1 1, T2 0', 'Full time: T1 1, T2 1']);
  const p = ev('post', 0, 'STATUS_POSTPONED', 0, 0); p.events[0].competitions[0].status.type.completed = false;
  assert.deepEqual(play('soccer', 'all', [ev('pre', 0, '', 0, 0), p]), []);
});
test('tennis sets', () => {
  const m = (state, x, y) => ({ events: [{ id: '9', groupings: [{ competitions: [{ id: '51', format: { regulation: { periods: 3 } }, status: { type: { state, completed: state === 'post' } }, competitors: [x, y].map((l, i) => ({ id: String(i + 1), winner: state === 'post' && i === 0, athlete: { id: String(i + 1), displayName: 'P' + (i + 1) }, linescores: l.map(([value, winner]) => ({ value, winner })) })) }] }] }] });
  assert.deepEqual(play('tennis', 'atp', [m('pre', [], []), m('in', [[2]], [[3]]), m('in', [[6, true]], [[4, false]]), m('in', [[6, true], [3, false]], [[4, false], [6, true]]), m('in', [[6, true], [3, false], [6, true]], [[4, false], [6, true], [2, false]]), m('post', [[6, true], [3, false], [6, true]], [[4, false], [6, true], [2, false]])]),
    ['Starting now: P1 vs P2', '1st set over: P1 vs P2: 6-4', '2nd set over: P1 vs P2: 6-4, 3-6', 'Match over: P1 beat P2: 6-4, 3-6, 6-2']);
});
test('fights', () => {
  const f = (state, w) => ({ events: [{ id: '9', competitions: [{ id: '61', status: { period: 2, displayClock: '3:10', type: { state, completed: state === 'post' } }, competitors: [1, 2].map(i => ({ id: String(i), winner: w === i, athlete: { id: String(i), displayName: 'F' + i } })) }] }] });
  assert.deepEqual(play('mma', 'ufc', [f('pre'), f('in'), f('post', 2)]), ['Starting now: F1 vs F2', 'Fight over: F2 beat F1, round 2 (3:10)']);
});
test('first sight is quiet', () => assert.deepEqual(play('football', 'nfl', [I(3, 7, 0)]), []));
test('choices', () => {
  const g = games('football', 'nfl', I(1, 0, 0))[0];
  assert.equal(wants({ mode: { nfl: 'all' } }, g), true); assert.equal(wants({ mode: { nfl: 'mine' }, teams: [{ sp: 'football', id: '3' }] }, g), false); assert.equal(wants({ mode: { nfl: 'mine' }, teams: [{ sp: 'football', id: '2' }] }, g), true); assert.equal(wants({ mode: { nfl: 'off' }, teams: [{ sp: 'football', id: '2' }] }, g), false);
  assert.deepEqual(feeds([{ mode: { nfl: 'all', nba: 'mine', soccer: 'mine', tennis: 'mine', mma: 'all' }, teams: [{ sp: 'soccer', lg: 'eng.1', id: '5' }], leagues: ['soccer|esp.1'] }]), ['football/nfl', 'soccer/all', 'soccer/esp.1', 'mma/ufc']);
});
