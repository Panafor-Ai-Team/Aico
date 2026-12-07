import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { isPanabotRendererUrl, PanabotRendererFiles } from '../PanabotRendererFiles';

let directory: string;
let files: PanabotRendererFiles;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'panachat-frame-'));
  await mkdir(path.join(directory, 'workspace', 'assets'), { recursive: true });
  await writeFile(path.join(directory, 'workspace', 'index.html'), '<title>Desktop</title>');
  await writeFile(
    path.join(directory, 'workspace', 'assets', 'app-123.js'),
    'window.fixture = true',
  );
  files = new PanabotRendererFiles(path.join(directory, 'workspace'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const read = (route: string, method = 'GET') => {
  const url = new URL('app://panabot' + route);
  return files.handle(new Request(url, { method }), url);
};
it('serves only local static resources with an isolated policy and correct module content type', async () => {
  const index = await read('/');
  expect(index.status).toBe(200);
  expect(await index.text()).toContain('<title>');
  const policy = index.headers.get('Content-Security-Policy');
  expect(policy).toContain("connect-src 'self'");
  expect(policy).toContain('frame-ancestors app://renderer');
  expect(policy).toContain("frame-src 'self'");
  expect(policy).toContain("form-action 'none'");
  const visualHost = await read('/visual-host.html');
  expect(visualHost.status).toBe(200);
  const visualPolicy = visualHost.headers.get('Content-Security-Policy');
  expect(visualPolicy).toContain("script-src 'unsafe-inline'");
  expect(visualPolicy).toContain("connect-src 'none'");
  expect(visualPolicy).toContain('frame-ancestors app://panabot');
  const asset = await read('/assets/app-123.js', 'HEAD');
  expect(asset.headers.get('content-type')).toContain('javascript');
  expect(await asset.text()).toBe('');
  expect((await read('/assets/app-123.js', 'POST')).status).toBe(405);
  for (const route of [
    '/trpc/agent',
    '/webapi/chat/aico',
    '/outside.txt',
    '/assets/%2e%2e%2foutside.js',
    '/assets/source.map',
    '/assets/missing.js',
  ])
    expect((await read(route)).status).toBe(404);
});
it('denies a static symlink to files outside the workspace', async () => {
  await writeFile(path.join(directory, 'private.js'), 'private');
  await symlink(
    path.join(directory, 'private.js'),
    path.join(directory, 'workspace', 'assets', 'link.js'),
  );
  expect((await read('/assets/link.js')).status).toBe(404);
});
it('compares complete origins', () => {
  expect(isPanabotRendererUrl('app://panabot/assets/x.js')).toBe(true);
  for (const url of [
    'app://panabot.evil',
    'app://panabot:123',
    'app://user@panabot',
    'https://panabot/',
    'app://renderer/',
    undefined,
  ])
    expect(isPanabotRendererUrl(url)).toBe(false);
});
