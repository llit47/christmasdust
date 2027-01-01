import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig, loadDetection } from '../src/config/index.js';
import { Monitor } from '../src/services/monitor.js';
import { parseAddress } from '../src/utils/address.js';

const rules = await loadDetection(new URL('../config/detection.json', import.meta.url));
const servers = Array.from({ length: 10 }, (_, i) => ({ ...parseAddress(`8.8.8.${i + 1}:27015`), name: `Christmas ${i}`, map: 'de_xmas' }));
async function fixture(overrides = {}) {
  let time = 1000000; const silent = new Set(); const config = readConfig({});
  const control = { result: { servers, successfulRequests: 1, partial: true, disabled: false }, saveFails: false };
  const monitor = new Monitor({ config, rules, discover: async () => control.result,
    query: async row => { if (silent.has(row.id)) throw Error('timeout'); return { name: row.name, map: row.map, numplayers: 1, maxplayers: 32 }; },
    store: { load: async () => null, save: async () => { if (control.saveFails) throw Error('disk full'); } },
    now: () => time, log: { warn() {} }, ...overrides });
  await monitor.init();
  return { monitor, silent, control, config, advance: ms => { time += ms; }, meta: () => monitor.snapshot().meta };
}

test('a capped Steam list and a few silent servers are partial but not degraded', async () => {
  const f = await fixture();
  assert.equal(f.meta().degraded, false);
  await f.monitor.run('discovery'); servers.slice(0, 2).forEach(row => f.silent.add(row.id)); await f.monitor.run('live');
  assert.equal(f.meta().discoveryPartial, true); assert.equal(f.meta().livePartial, true);
  assert.equal(f.meta().degraded, false);
});

test('one failed single-server refresh does not degrade the service', async () => {
  const f = await fixture(); await f.monitor.run('discovery'); await f.monitor.run('live');
  f.silent.add(servers[0].id); await f.monitor.run('live', [servers[0].id]);
  assert.equal(f.meta().livePartial, true); assert.equal(f.meta().degraded, false);
});

test('losing most servers degrades once they are stale and recovers', async () => {
  const f = await fixture(); await f.monitor.run('discovery'); await f.monitor.run('live');
  servers.slice(0, 6).forEach(row => f.silent.add(row.id));
  f.advance(f.config.staleAfter + 1); await f.monitor.run('live');
  assert.equal(f.meta().stale, false); assert.equal(f.meta().degraded, true);
  f.silent.clear(); f.advance(3600000); await f.monitor.run('discovery'); await f.monitor.run('live');
  assert.equal(f.meta().degraded, false);
});

test('overdue discovery degrades while live data stays fresh, unless discovery is disabled', async () => {
  const f = await fixture(); await f.monitor.run('discovery');
  f.control.result = { servers: [], successfulRequests: 0, partial: true, disabled: false };
  f.advance(3 * f.config.discoveryInterval); await f.monitor.run('discovery'); await f.monitor.run('live');
  assert.equal(f.meta().degraded, false);
  f.advance(1); assert.equal(f.meta().degraded, true); assert.equal(f.monitor.snapshot().servers.length, 10);
  f.control.result = { servers: [], successfulRequests: 0, partial: false, disabled: true };
  await f.monitor.run('discovery'); assert.equal(f.meta().degraded, false);
});

test('a first discovery or live cycle that fails completely, and failed saves, are degraded', async () => {
  const noSteam = await fixture(); noSteam.control.result = { servers: [], successfulRequests: 0, partial: true, disabled: false };
  await noSteam.monitor.run('discovery'); assert.equal(noSteam.meta().degraded, true);
  const noLive = await fixture(); await noLive.monitor.run('discovery'); servers.forEach(row => noLive.silent.add(row.id));
  await noLive.monitor.run('live'); assert.equal(noLive.meta().degraded, true);
  const noDisk = await fixture(); noDisk.control.saveFails = true; await noDisk.monitor.run('discovery');
  assert.equal(noDisk.meta().persistenceError, true); assert.equal(noDisk.meta().degraded, true);
});
