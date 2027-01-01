import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontendRoutes } from '../src/routes/frontend.js';

const source = fileURLToPath(new URL('../public', import.meta.url));
async function serve(t, directory) {
  const server = express().use(frontendRoutes(directory)).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return path => fetch(`http://127.0.0.1:${server.address().port}${path}`);
}
const assets = html => [/href="([^"]+style\.css)"/, /src="([^"]+app\.js)"/].map(pattern => html.match(pattern)[1]);

test('a release changes every asset URL so cached files cannot mix with new HTML', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'christmasdust-assets-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(source, directory, { recursive: true });
  const first = await serve(t, directory);
  const page = await first('/');
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const before = assets(await page.text());
  for (const path of before) {
    assert.match(path, /^\/assets\/[0-9a-f]{16}\//);
    assert.equal((await first(path)).status, 200);
  }
  // Relative imports resolve inside the same versioned directory.
  const rendered = await first(new URL('./render.js', `http://x${before[1]}`).pathname);
  assert.equal(rendered.status, 200);
  assert.match(rendered.headers.get('content-type'), /javascript/);

  // Changing only an imported module must also move the entry point and stylesheet.
  await writeFile(join(directory, 'js', 'render.js'), '// next release\n');
  const second = await serve(t, directory);
  const after = assets(await (await second('/index.html')).text());
  before.forEach((path, i) => assert.notEqual(after[i], path));
  const stale = await second(before[0]);
  assert.equal(stale.status, 404);
  assert.equal(stale.headers.get('cache-control'), 'no-store');
});

test('unversioned files stay reachable and dotfiles stay private', async t => {
  const get = await serve(t, source);
  for (const path of ['/style.css', '/js/app.js', '/favicon.svg']) assert.equal((await get(path)).status, 200);
  assert.notEqual((await get('/.env')).status, 200);
});
