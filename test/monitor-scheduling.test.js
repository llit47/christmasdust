import test from 'node:test';
import assert from 'node:assert/strict';
import { Monitor } from '../src/services/monitor.js';
import { readConfig, loadDetection } from '../src/config/index.js';
import { parseAddress } from '../src/utils/address.js';
import { combinedDiscovery } from '../src/services/combined-discovery.js';
import { STEAM_PAUSE_MS, steamDiscovery } from '../src/services/discovery.js';

const rules = await loadDetection(new URL('../config/detection.json', import.meta.url));
const candidate = { ...parseAddress('8.8.8.8:27015'), name: 'Xmas Public', map: 'de_dust2' };
const store = { load: async () => null, save: async () => {} };

const settle = () => new Promise(resolve => setImmediate(resolve));
function scheduled(t, { saved = null } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = []; const held = { discovery: null, live: null }; const control = { hold: false, fail: false };
  const work = async kind => {
    calls.push(kind);
    if (control.hold) await new Promise(resolve => { held[kind] = resolve; });
  };
  const monitor = new Monitor({ rules, store: { load: async () => saved, save: async () => {} }, config: readConfig({}), log: { warn() {} },
    discover: async () => { await work('discovery'); if (control.fail) throw Error('Steam down'); return { servers: [candidate], successfulRequests: 1 }; },
    query: async () => { await work('live'); return candidate; } });
  return { monitor, calls, held, control, tick: ms => t.mock.timers.tick(ms) };
}

test('a slow Steam collection never delays live refreshes and is applied once', async t => {
  const { monitor, calls, held, control, tick } = scheduled(t);
  await monitor.init(); monitor.start(); await monitor.initial;
  const before = monitor.state.lastDiscoveryAt;
  // Live cycles complete normally until discovery is due, then discovery hangs.
  for (let i = 0; i < 13; i++) { tick(45000); await settle(); }
  control.hold = true; tick(15000); await settle();
  assert.equal(calls.at(-1), 'discovery'); assert.equal(monitor.busy, null);
  control.hold = false;
  const live = calls.filter(kind => kind === 'live').length;
  for (let i = 0; i < 3; i++) { tick(45000); await settle(); }
  assert.equal(calls.filter(kind => kind === 'live').length, live + 3);
  tick(600000); await settle();
  assert.equal(calls.filter(kind => kind === 'discovery').length, 2);
  held.discovery(); await settle();
  assert.ok(monitor.state.lastDiscoveryAt >= before); assert.equal(monitor.collecting, null);
  assert.equal(calls.filter(kind => kind === 'discovery').length, 2);
  // The next collection is due a full interval after the previous one was applied.
  tick(600000); await settle();
  assert.equal(calls.filter(kind => kind === 'discovery').length, 3);
  monitor.stop();
});

test('a collection finishing during a live cycle waits for its turn', async t => {
  const { monitor, calls, held, control, tick } = scheduled(t);
  await monitor.init(); monitor.start(); await monitor.initial;
  control.hold = true; tick(45000); await settle(); tick(555000); await settle();
  assert.equal(monitor.busy, 'live'); assert.deepEqual(calls, ['discovery', 'live', 'live', 'discovery']);
  held.discovery(); await settle();
  assert.equal(monitor.busy, 'live'); assert.ok(monitor.collecting);
  held.live(); await settle();
  assert.equal(monitor.busy, null); assert.equal(monitor.collecting, null);
  monitor.stop();
});

test('a failed collection keeps data, is reported and is retried after the interval', async t => {
  const { monitor, calls, control, tick } = scheduled(t);
  await monitor.init(); monitor.start(); await monitor.initial;
  control.fail = true; tick(600000); await settle();
  assert.equal(monitor.state.discoveryPartial, true); assert.equal(monitor.servers.size, 1);
  control.fail = false; tick(600000); await settle();
  assert.equal(calls.filter(kind => kind === 'discovery').length, 3);
  assert.equal(monitor.state.discoveryPartial, false);
  monitor.stop();
});

test('restored servers are refreshed before the slow first discovery', async t => {
  const saved = { schema: 1, state: {}, servers: [{ ...candidate, classification: { confidence: 'high', reasons: [] }, discoveredAt: Date.now() }] };
  const { monitor, calls } = scheduled(t, { saved });
  await monitor.init(); monitor.start(); await monitor.initial;
  assert.deepEqual(calls, ['live', 'discovery', 'live']);
  monitor.stop();
});

test('production discovery asks Steam one request at a time with a pause between them', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  let asked = 0;
  globalThis.fetch = async () => { asked++; return Response.json({ response: { servers: [] } }); };
  const pending = combinedDiscovery(readConfig({ STEAM_API_KEY: 'a'.repeat(32) }), rules)();
  await settle(); assert.equal(asked, 1);
  t.mock.timers.tick(STEAM_PAUSE_MS - 1); await settle(); assert.equal(asked, 1);
  t.mock.timers.tick(1); await settle(); assert.equal(asked, 2);
  for (let i = 2; i < 26; i++) { t.mock.timers.tick(STEAM_PAUSE_MS); await settle(); }
  const result = await pending;
  assert.equal(asked, 26); assert.equal(result.successfulRequests, 26);
});

test('only never-verified automatic endpoints back off across discovery and restore', async () => {
  let now = 1000000, saved;
  const curated = parseAddress('1.1.1.1:27015');
  const verified = { ...parseAddress('9.9.9.9:27015'), name: 'Xmas Verified' };
  const queried = [];
  const options = { config: readConfig({}), rules: { ...rules, include: [curated] },
    store: { load: async () => saved, save: async value => { saved = structuredClone(value); } },
    discover: async () => ({ servers: [candidate, verified], successfulRequests: 1 }),
    now: () => now, query: async row => {
      queried.push(row.id);
      if (row.id === verified.id && now === 1000000) return { ...verified, players: 5 };
      if (row.id === candidate.id && now >= 1300000) return candidate;
      throw new Error('timeout');
    } };
  let monitor = new Monitor(options);
  await monitor.init();
  await monitor.run('discovery');
  for (let i = 0; i < 3; i++) await monitor.run('live');
  now += 45000;
  await monitor.run('discovery');
  monitor = new Monitor(options);
  await monitor.init();
  queried.length = 0;
  await monitor.run('live');
  assert.deepEqual(queried.sort(), [curated.id, verified.id].sort());
  assert.equal(monitor.coverage.live.queriedEndpoints, 2);
  assert.equal(monitor.servers.get(candidate.id).misses, 3);
  assert.equal(monitor.servers.get(verified.id).players, 5);
  now += 255000;
  await monitor.run('live');
  assert.equal(monitor.servers.get(candidate.id).misses, 0);
  assert.equal(monitor.servers.get(candidate.id).status, 'online');
});

test('Steam reports safe HTTP and timeout causes once per outage, never raw errors', async () => {
  const config = readConfig({ STEAM_API_KEY: 'a'.repeat(32) });
  const warnings = [];
  let healthy = false;
  const discover = steamDiscovery(config, rules, async url => {
    if (healthy) return Response.json({ response: { servers: [] } });
    if (url.searchParams.get('filter').includes('*christmas*')) return new Response('', { status: 503 });
    if (url.searchParams.get('filter').includes('*xmas*')) throw new DOMException(url.href, 'TimeoutError');
    throw new Error(url.href);
  }, { warn: message => warnings.push(message) });
  await discover();
  await discover();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /HTTP 503/);
  assert.match(warnings[0], /timeout/);
  assert.doesNotMatch(warnings[0], /https|key=|aaaa/);
  healthy = true;
  await discover();
  healthy = false;
  await discover();
  assert.equal(warnings.length, 2);
});

test('long failure series retry after fifteen minutes without counting skipped probes', async () => {
  let now = 1000000;
  const monitor = new Monitor({ rules, store, config: readConfig({}), now: () => now,
    discover: async () => ({ servers: [candidate], successfulRequests: 1 }),
    query: async () => { throw new Error('timeout'); } });
  await monitor.init();
  await monitor.run('discovery');
  for (let i = 0; i < 6; i++) {
    await monitor.run('live');
    now += 300000;
  }
  await monitor.run('live');
  assert.equal(monitor.coverage.live.queriedEndpoints, 0);
  assert.equal(monitor.servers.get(candidate.id).misses, 6);
  now += 600000;
  await monitor.run('live');
  assert.equal(monitor.servers.get(candidate.id).misses, 7);
});
