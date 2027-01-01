import test from 'node:test';
import assert from 'node:assert/strict';
import { Monitor } from '../src/services/monitor.js';
import { readConfig, loadDetection } from '../src/config/index.js';
import { parseAddress } from '../src/utils/address.js';
import { steamDiscovery } from '../src/services/discovery.js';

const rules = await loadDetection(new URL('../config/detection.json', import.meta.url));
const candidate = { ...parseAddress('8.8.8.8:27015'), name: 'Xmas Public', map: 'de_dust2' };
const store = { load: async () => null, save: async () => {} };

test('due jobs wait for the other cycle, run once and alternate even when both are slow', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  let release;
  const work = async kind => {
    calls.push(kind);
    if (calls.length > 2) await new Promise(resolve => { release = resolve; });
  };
  const monitor = new Monitor({ rules, store, config: readConfig({}),
    discover: async () => { await work('discovery'); return { servers: [candidate], successfulRequests: 1 }; },
    query: async () => { await work('live'); return candidate; } });
  await monitor.init();
  monitor.start();
  await monitor.initial;
  t.mock.timers.tick(45000);
  t.mock.timers.tick(555000);
  assert.deepEqual(calls, ['discovery', 'live', 'live']);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(monitor.busy, 'discovery');
  t.mock.timers.tick(45000);
  t.mock.timers.tick(600000);
  assert.equal(calls.length, 4);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(monitor.busy, 'live');
  t.mock.timers.tick(600000);
  monitor.stop();
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['discovery', 'live', 'live', 'discovery', 'live']);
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
    if (url.searchParams.get('filter').endsWith('region\\0')) return new Response('', { status: 503 });
    if (url.searchParams.get('filter').endsWith('region\\1')) throw new DOMException(url.href, 'TimeoutError');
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
