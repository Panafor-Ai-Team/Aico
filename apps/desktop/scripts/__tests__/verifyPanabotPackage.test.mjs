import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { verifyPanabotPackage } from '../verifyPanabotPackage.mjs';

const fixtures = [];
function makePackage(platform) {
  const output = mkdtempSync(path.join(tmpdir(), 'panabot-inventory-'));
  fixtures.push(output);
  const resources =
    platform === 'darwin'
      ? path.join(output, 'Panachat.app/Contents/Resources')
      : path.join(output, 'resources');
  const write = (file, text) => {
    const dest = path.join(resources, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, text);
  };
  write('app/resources/panabot/NOTICE.txt', 'Synthetify Labs');
  write('app/resources/panabot/OpenBot-LICENSE.txt', 'PolyForm');
  write(
    'app/resources/panabot/catalog.json',
    JSON.stringify({ revision: 'a'.repeat(40), apps: [{ id: 'sample' }] }),
  );
  write(
    'app/dist/main/index.js',
    'PANABOT_UNTRUSTED_CALLER PANABOT_VOICE_MODEL dictationStatus panabotBrowser panabotDevice panabotIntegrations',
  );
  write('app/dist/preload/index.js', 'preload');
  write('app/dist/renderer/assets/opaque.js', 'route="/me/panabot"');
  const check = () =>
    verifyPanabotPackage({
      appOutDir: output,
      electronPlatformName: platform,
      packager: { appInfo: { productFilename: 'Panachat' } },
    });
  return { check, resources, write };
}
afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { force: true, recursive: true });
});

it.each(['linux', 'darwin', 'win32'])('checks the packaged resource layout on %s', (platform) => {
  const { check } = makePackage(platform);
  expect(check).not.toThrow();
});

it('rejects extra resources and unpacked vendor trees outside the app archive', () => {
  const { check, write } = makePackage('linux');
  write('plugin-binaries/vendor/OpenBot/native.bin', 'fixture');
  expect(check).toThrow(/unexpected source/);
});

it('rejects duplicate entries in a packaged catalog', () => {
  const { check, write } = makePackage('linux');
  write(
    'app/resources/panabot/catalog.json',
    JSON.stringify({ revision: 'a'.repeat(40), apps: [{ id: 'same' }, { id: 'same' }] }),
  );
  expect(check).toThrow(/invalid app IDs/);
});

it('rejects an embedded environment and a missing controller', () => {
  const { check, resources, write } = makePackage('win32');
  write('app/dist/.env.local', 'fixture');
  expect(check).toThrow(/unexpected source/);
  rmSync(path.join(resources, 'app/dist/.env.local'));
  write('app/dist/main/index.js', 'panabotBrowser panabotDevice panabotIntegrations');
  expect(check).toThrow(/missing PanaBot main-process modules/);
});
