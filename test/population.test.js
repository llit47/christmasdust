import test from 'node:test';
import assert from 'node:assert/strict';
import { likelyPlayers, reportedBots, steadyPopulation } from '../public/js/population.js';
import { rankServers } from '../public/js/ranking.js';
import { filterServers } from '../public/js/filters.js';
import { createHistoryPoller, HISTORY_REFRESH_MS } from '../public/js/player-history.js';

const flat = (value, count = 48) => Array.from({ length: 48 }, (_, i) => i < count ? value : null);
const row = (id, overrides = {}) => ({ id, name: 'Xmas', map: 'de_xmas', status: 'online', stale: false, password: false,
  players: 10, maxPlayers: 32, bots: 0, classification: { confidence: 'high', score: 12 }, ...overrides });
const filters = { search: '', country: '', map: '', confidence: '', slots: false, hideEmpty: false, hideBots: false, favorites: false };

test('steady population needs enough measured hours and tolerates a brief restart', () => {
  const server = row('a', { players: 24 });
  assert.equal(steadyPopulation(flat(24), server), true);
  assert.equal(steadyPopulation(flat(24).map((n, i) => i === 7 ? 0 : n), server), true);
  assert.equal(steadyPopulation(flat(24, 40), server), true);
  assert.equal(steadyPopulation(flat(24, 39), server), false);
  assert.equal(steadyPopulation(undefined, server), false);
});

test('a count that moves by up to two players is flat and a wider range is not', () => {
  const wave = top => flat(20).map((n, i) => n + (i % 2) * top);
  assert.equal(steadyPopulation(wave(1), row('a', { players: 20 })), true);
  assert.equal(steadyPopulation(wave(2), row('a', { players: 20 })), true);
  assert.equal(steadyPopulation(wave(2.5), row('a', { players: 20 })), false);
});

test('one or two constant players are flat unless the server empties during the day', () => {
  const small = row('a', { players: 2 });
  assert.equal(steadyPopulation(flat(2).map((n, i) => i % 9 ? n : 2.2), small), true);
  assert.equal(steadyPopulation(flat(1), row('a', { players: 1 })), true);
  // A small real server: one or two people by day, nobody for a few hours at night.
  assert.equal(steadyPopulation(flat(2).map((n, i) => i < 6 ? 0 : n - i % 2), small), false);
});

test('bots that fill empty slots do not make a real population flat', () => {
  // Observed: the total stays at 14 while declared bots move between 10 and 12.
  for (const bots of [10, 12]) assert.equal(steadyPopulation(flat(14), row('a', { players: 14, bots })), false);
  assert.equal(steadyPopulation(flat(10), row('a', { players: 10, bots: 1 })), true);
});

test('changing, empty and declared-bot populations are not flagged', () => {
  assert.equal(steadyPopulation(flat(0).map((_, i) => 10 + i % 5), row('a')), false);
  assert.equal(steadyPopulation(flat(0), row('a', { players: 0 })), false);
  assert.equal(steadyPopulation(flat(10), row('a', { bots: 10 })), false);
});

test('declared bots are bounded by players and missing values count as none', () => {
  assert.equal(reportedBots(row('a', { bots: 40 })), 10);
  assert.equal(reportedBots(row('a', { bots: null })), 0);
  assert.equal(likelyPlayers(row('a', { bots: 4 })), 6);
  assert.equal(likelyPlayers(row('a'), true), 0);
});

test('ranking and filtering treat bot-only and flat servers alike and hide only flat ones by default', () => {
  const rows = [row('flat', { players: 30 }), row('bots', { players: 20, bots: 20 }), row('empty', { players: 0 }),
    row('people', { players: 3, classification: { confidence: 'probable', score: 1 } }), row('full', { players: 32 })];
  const steadyIds = new Set(['flat']);
  assert.equal(rankServers(rows, { steadyIds })[0].id, 'people');
  assert.deepEqual(rankServers(rows, { steadyIds, sort: 'players' }).map(r => r.id), ['full', 'people', 'flat', 'bots', 'empty']);
  const ids = value => filterServers(rows, { ...filters, ...value }, new Set(), new Set(), steadyIds).map(r => r.id);
  assert.deepEqual(ids({}), ['bots', 'empty', 'people', 'full']);
  assert.deepEqual(ids({ showFlat: true }), ['flat', 'bots', 'empty', 'people', 'full']);
  assert.deepEqual(ids({ hideBots: true }), ['empty', 'people', 'full']);
  assert.deepEqual(ids({ hideBots: true, showFlat: true }), ['flat', 'empty', 'people', 'full']);
  const saved = (hidden, value = {}) => filterServers(rows, { ...filters, ...value }, new Set(['flat']), hidden, steadyIds).map(r => r.id);
  assert.ok(saved(new Set()).includes('flat'));
  assert.deepEqual(saved(new Set(), { favorites: true }), ['flat']);
  // A flat server that is briefly at zero keeps its label, so the filter still hides it.
  assert.deepEqual(filterServers([row('flat', { players: 0 })], filters, new Set(), new Set(), steadyIds), []);
});

test('Favorites keeps saved unavailable servers reachable but respects Hidden', () => {
  const rows = [row('a', { status: 'offline' }), row('b', { stale: true }), row('c')];
  const ids = (favorites, hidden = []) => filterServers(rows, { ...filters, favorites }, new Set(['a', 'b']), new Set(hidden)).map(r => r.id);
  assert.deepEqual(ids(false), ['c']);
  assert.deepEqual(ids(true), ['a', 'b']);
  assert.deepEqual(ids(true, ['a']), ['b']);
});

test('a history tick slightly earlier than the previous delayed tick still refreshes', async () => {
  let now = 1000000; let calls = 0;
  const poll = createHistoryPoller({ now: () => now, isHidden: () => false, onHistory() {},
    fetchHistory: async () => { calls++; throw Error('offline'); } });
  await poll(); now += HISTORY_REFRESH_MS - 40; await poll();
  assert.equal(calls, 2);
});
