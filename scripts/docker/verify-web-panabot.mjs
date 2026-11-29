// Exercise the real production web renderer at the desktop-only deep link.
// Usage: node scripts/docker/verify-web-panabot.mjs dist/desktop
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

import { chromium } from '@playwright/test';

assert(process.argv[2], 'Pass the production web build directory.');
const build = path.resolve(process.argv[2]);
const types = {
  '.css': 'text/css', '.html': 'text/html', '.ico': 'image/x-icon',
  '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
};
const requested = new Set();
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  requested.add(pathname);
  let relative = pathname.replace(/^\/(?:_spa\/)?/, '');
  if (pathname === '/' || pathname === '/me/panabot') relative = 'index.html';
  const file = path.resolve(build, relative);
  if (!file.startsWith(build + path.sep)) { res.writeHead(403).end(); return; }
  if (pathname.startsWith('/trpc/')) {
    const names = new URL(req.url, 'http://localhost').pathname.split('/').pop().split(',');
    const responses = names.map(() => ({ result: { data: { json: null } } }));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.includes('batch=') ? responses : responses[0]));
    return;
  }
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ args: ['--disable-dev-shm-usage'], channel: process.env.PANABOT_WEB_CHROME_CHANNEL, headless: true });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin + '/me/panabot');
  await page.waitForFunction(() => (document.getElementById('root')?.textContent || '').trim().length > 10);
  assert.equal(await page.evaluate(() => typeof window.electronAPI), 'undefined');
  assert.equal(await page.getByRole('heading', { name: 'PanaBot', exact: true }).count(), 0);
  assert.equal(await page.locator('a[href="/me/panabot"]').count(), 0);
  assert(!/Allow local execution|Enable on this computer|PanaBot/i.test(await page.locator('body').innerText()));
  assert(![...requested].some((url) => /\/assets\/[^/]*panabot|\/api\/panabot|\/trpc\/[^/]*panabot/i.test(url)));
  console.info('Verified production web deep link rendered without PanaBot UI, IPC or feature chunk.');
} finally {
  if (browser) await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
