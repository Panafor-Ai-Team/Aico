import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import openBotSource from '../../panabot-openbot/source.json';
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
  write(
    'app/dist/panabot-openbot/index.html',
    '<script type="module" src="./assets/openbot.js"></script>',
  );
  write('app/dist/panabot-openbot/assets/openbot.js', 'document.title = "PanaBot"');
  write('app/dist/panabot-openbot/OpenBot-revision.txt', openBotSource.revision);
  write('app/dist/panabot-openbot/OpenBot-LICENSE.txt', 'PolyForm');
  write('app/dist/panabot-openbot/OpenBot-NOTICE.txt', 'Synthetify Labs');
  write('app/dist/panabot-openbot/Arc-Pro-NOTICE.txt', 'https://uiarc.dev/license');
  if (platform !== 'darwin') write('panabot-computer/LICENSE.md', 'fixture');
  if (platform === 'linux') {
    write('panabot-computer/cua-driver', 'fixture');
    chmodSync(path.join(resources, 'panabot-computer/cua-driver'), 0o755);
  }
  if (platform === 'win32') {
    write('panabot-computer/cua-driver.exe', 'fixture');
    write('panabot-computer/cua-driver-uia.exe', 'fixture');
  }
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

it('reads nested resources from a real ASAR archive on the build host', async () => {
  const require = createRequire(import.meta.url);
  const builder = createRequire(require.resolve('electron-builder'));
  const library = createRequire(builder.resolve('app-builder-lib'));
  const asar = library('@electron/asar');
  const { check, resources } = makePackage('win32');
  const app = path.join(resources, 'app');
  await asar.createPackage(app, path.join(resources, 'core.asar'));
  rmSync(app, { recursive: true });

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

it('rejects the wrong OpenBot revision and a missing renderer asset', () => {
  const { check, resources, write } = makePackage('linux');
  write('app/dist/panabot-openbot/OpenBot-revision.txt', 'f'.repeat(40));
  expect(check).toThrow(/unexpected embedded OpenBot revision/);
  write('app/dist/panabot-openbot/OpenBot-revision.txt', openBotSource.revision);
  rmSync(path.join(resources, 'app/dist/panabot-openbot/assets/openbot.js'));
  expect(check).toThrow(/missing embedded OpenBot entry module/);
});

it('rejects an embedded environment and a missing controller', () => {
  const { check, resources, write } = makePackage('win32');
  write('app/dist/.env.local', 'fixture');
  expect(check).toThrow(/unexpected source/);
  rmSync(path.join(resources, 'app/dist/.env.local'));
  write('app/dist/main/index.js', 'panabotBrowser panabotDevice panabotIntegrations');
  expect(check).toThrow(/missing PanaBot main-process modules/);
});

it('rejects a Windows package missing the UIA driver', () => {
  const { check, resources } = makePackage('win32');
  rmSync(path.join(resources, 'panabot-computer/cua-driver-uia.exe'));
  expect(check).toThrow(/cua-driver-uia/);
});
