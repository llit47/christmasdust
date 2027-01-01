import express from 'express';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A CDN may keep CSS and modules for hours despite max-age=0. Content-addressed
// paths stop a page from combining files from different releases; relative module
// imports inherit the same prefix.
export function frontendRoutes(directory) {
  const hash = createHash('sha256');
  const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name)).sort();
  for (const file of files) hash.update(file.slice(directory.length)).update('\0').update(readFileSync(file)).update('\0');
  const prefix = `/assets/${hash.digest('hex').slice(0, 16)}`;
  const html = readFileSync(join(directory, 'index.html'), 'utf8')
    .replace('href="/style.css"', `href="${prefix}/style.css"`).replace('src="/js/app.js"', `src="${prefix}/js/app.js"`);
  const router = express.Router();
  router.get(['/', '/index.html'], (_req, res) => res.set('Cache-Control', 'no-cache').type('html').send(html));
  router.use(prefix, express.static(directory, { maxAge: 0, dotfiles: 'deny', index: false }));
  // Another release's asset must not be cached as a permanent error.
  router.use('/assets', (_req, res) => res.set('Cache-Control', 'no-store').sendStatus(404));
  router.use(express.static(directory, { maxAge: 0, dotfiles: 'deny', index: false }));
  return router;
}
