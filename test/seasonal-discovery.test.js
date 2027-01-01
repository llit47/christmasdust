import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig, loadDetection } from '../src/config/index.js';
import { classify } from '../src/domain/classify.js';
import { combinedDiscovery } from '../src/services/combined-discovery.js';
import { steamDiscovery, targetedTerms } from '../src/services/discovery.js';
import { Monitor } from '../src/services/monitor.js';
import { parseAddress } from '../src/utils/address.js';

const rules = await loadDetection(new URL('../config/detection.json', import.meta.url));
const config = readConfig({ STEAM_API_KEY: 'a'.repeat(32) });
const json = response => new Response(JSON.stringify({ response }));
const filterOf = url => url.searchParams.get('filter');
const quiet = () => { const lines = []; return { lines, warn: line => lines.push(line) }; };

test('observed seasonal names classify while observed lookalikes stay out', () => {
  for (const name of ['Feliz Navidad CS', 'CRĂCIUN Fericit', 'Swiateczne Granie@pukawka.pl', 'Świąteczny Serwer', 'Новогодний Паблик'])
    assert.equal(classify({ name, map: 'de_dust2' }, rules).confidence, 'high', name);
  for (const name of ['MajorXMAS', 'ZIMA 1.6', 'РОЖДЁННЫЕ В СССР'])
    assert.equal(classify({ name, map: 'de_dust2' }, rules).confidence, 'none', name);
  assert.equal(classify({ name: 'No Navidad', map: 'de_dust2' }, rules).confidence, 'none');
});

test('built-in seasonal words respect configured terms and leave the operator file unchanged', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'christmasdust-seasonal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'detection.json');
  const source = JSON.stringify({ version: 2, strong: ['xmas', 'Crăciun'], related: [], weak: ['navidad'], include: [], exclude: [] });
  await writeFile(path, source);
  const loaded = await loadDetection(path);
  assert.deepEqual(loaded.strong, ['xmas', 'Crăciun', 'swiateczne', 'swiateczny', 'новогодний']);
  assert.deepEqual(loaded.weak, ['navidad']);
  assert.equal(await readFile(path, 'utf8'), source);
});

test('every shipped ASCII term is searched within three cycles', async () => {
  const asked = new Set();
  const discover = steamDiscovery(config, rules, async url => {
    const name = filterOf(url).split('name_match\\')[1];
    if (name) asked.add(name.slice(1, -1));
    return json({ servers: [] });
  });
  for (let cycle = 0; cycle < 3; cycle++) await discover();
  const expected = targetedTerms(rules);
  for (const term of ['navidad', 'craciun', 'swiateczne', 'swiateczny', 'santa', 'jinglebells']) assert.ok(expected.includes(term), term);
  for (const term of expected) assert.ok(asked.has(term), term);
});

test('names precede maps, one region comes last and no match is not a failure', async () => {
  const log = quiet(); const filters = [];
  const result = await steamDiscovery(config, rules, async url => {
    filters.push(filterOf(url));
    return json(filterOf(url).includes('\\region\\') ? { servers: [] } : {});
  }, log)();
  const kinds = filters.map(filter => filter.split('\\')[5]);
  assert.deepEqual(kinds, [...Array(5).fill('name_match'), ...Array(20).fill('map'), 'region']);
  assert.equal(result.partial, false);
  assert.equal(result.successfulRequests, filters.length);
  assert.deepEqual(log.lines, []);
});

test('an empty region and malformed targeted bodies remain failures', async () => {
  const run = async reply => steamDiscovery(config, rules, async url => reply(filterOf(url)), quiet())();
  const region = await run(filter => json(filter.includes('\\region\\') ? {} : { servers: [] }));
  assert.equal(region.partial, true); assert.equal(region.successfulRequests, 25);
  for (const body of [{}, { response: null }, { response: [] }, { response: { servers: null } }]) {
    const broken = await run(filter => filter.includes('name_match\\*christmas*') ? new Response(JSON.stringify(body)) : json({ servers: [] }));
    assert.equal(broken.partial, true, JSON.stringify(body));
    assert.equal(broken.successfulRequests, 25);
  }
});

test('a server found only by a seasonal name is admitted, queried live, shown and kept after a no-match cycle', async () => {
  const found = { ...parseAddress('8.8.8.8:27015'), name: 'Feliz Navidad Publico' };
  const cyrillic = { ...parseAddress('1.1.1.1:27015'), name: 'Новогодний Паблик' };
  const lookalike = { ...parseAddress('9.9.9.9:27015'), name: 'ZIMA 1.6' };
  const row = server => ({ addr: server.id, appid: 10, gamedir: 'cstrike', name: server.name, map: 'de_dust2' });
  let matching = true;
  const web = steamDiscovery(config, rules, async url => {
    const filter = filterOf(url);
    if (filter.includes('\\region\\')) return json({ servers: filter.endsWith('region\\2') ? [row(cyrillic), row(lookalike)] : [] });
    return json(matching && filter.includes('*navidad*') ? { servers: [row(found)] } : {});
  }, quiet());
  const queried = [];
  const monitor = new Monitor({ config, rules, discover: combinedDiscovery(config, rules, { web }),
    query: async server => { queried.push(server.id); return { name: server.name, map: 'de_dust2', numplayers: 5, maxplayers: 32 }; },
    store: { load: async () => null, save: async () => {} }, now: () => 1000000, log: { warn() {} } });
  await monitor.init();
  for (let cycle = 0; cycle < 3; cycle++) await monitor.run('discovery');
  await monitor.run('live');
  const visible = () => monitor.snapshot().servers.map(server => server.id).sort();
  assert.ok(queried.includes(found.id));
  assert.deepEqual(visible(), [cyrillic.id, found.id].sort());
  assert.equal(monitor.state.discoveryPartial, false);
  matching = false;
  await monitor.run('discovery');
  assert.deepEqual(visible(), [cyrillic.id, found.id].sort());
});
