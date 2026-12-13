import assert from 'node:assert/strict';
import { accessSync, constants, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Use the ASAR implementation installed with the packager that wrote the
// archive. The --dir / asar=false developer build has the same inventory.
const require = createRequire(import.meta.url);
const openBotSource = require('../panabot-openbot/source.json');

function inventory(resources) {
  const archive = path.join(resources, 'core.asar');
  if (existsSync(archive)) {
    const builder = createRequire(require.resolve('electron-builder'));
    const library = createRequire(builder.resolve('app-builder-lib'));
    const asar = library('@electron/asar');
    return {
      names: asar.listPackage(archive).map((name) => name.replaceAll('\\', '/').replace(/^\//, '')),
      read: (name) => asar.extractFile(archive, path.normalize(name)).toString('utf8'),
    };
  }
  const app = path.join(resources, 'app');
  const names = readdirSync(app, { recursive: true }).map((name) => name.replaceAll('\\', '/'));
  return { names, read: (name) => readFileSync(path.join(app, name), 'utf8') };
}

export function verifyPanabotPackage(context) {
  const resources =
    context.electronPlatformName === 'darwin'
      ? path.join(
          context.appOutDir,
          context.packager.appInfo.productFilename + '.app',
          'Contents',
          'Resources',
        )
      : path.join(context.appOutDir, 'resources');
  const computer = path.join(resources, 'panabot-computer');
  if (context.electronPlatformName === 'linux') {
    accessSync(path.join(computer, 'cua-driver'), constants.R_OK | constants.X_OK);
    accessSync(path.join(computer, 'LICENSE.md'), constants.R_OK);
  } else if (context.electronPlatformName === 'win32') {
    for (const file of ['cua-driver.exe', 'cua-driver-uia.exe', 'LICENSE.md'])
      accessSync(path.join(computer, file), constants.R_OK);
  }
  const { names, read } = inventory(resources);
  const list = new Set(names);
  assert(list.has('resources/panabot/NOTICE.txt'), 'missing desktop PanaBot attribution');
  assert(
    read('resources/panabot/NOTICE.txt').includes('Synthetify Labs'),
    'incomplete desktop attribution',
  );
  assert(
    read('resources/panabot/OpenBot-LICENSE.txt').includes('PolyForm'),
    'missing component license',
  );
  const catalog = JSON.parse(read('resources/panabot/catalog.json'));
  assert(
    /^[0-9a-f]{40}$/.test(catalog.revision) &&
      Array.isArray(catalog.apps) &&
      catalog.apps.length > 0,
    'missing versioned local app catalog',
  );
  const ids = catalog.apps.map((app) => app.id);
  assert(
    ids.every((id) => typeof id === 'string' && id.length > 0) && new Set(ids).size === ids.length,
    'invalid app IDs in packaged catalog',
  );
  assert(
    names.some((name) => /^dist\/preload\/[^/]+\.c?js$/.test(name)),
    'missing Electron preload',
  );
  const main = names.filter((name) => /^dist\/main\/.*\.(?:m?js|cjs)$/.test(name));
  const missing = new Set([
    'PANABOT_UNTRUSTED_CALLER',
    'PANABOT_VOICE_MODEL',
    'dictationStatus',
    'panabotBrowser',
    'panabotDevice',
    'panabotIntegrations',
  ]);
  for (const name of main) {
    if (!missing.size) break;
    const code = read(name);
    for (const marker of missing) if (code.includes(marker)) missing.delete(marker);
  }
  assert.equal(missing.size, 0, 'missing PanaBot main-process modules: ' + [...missing].join(', '));
  const renderer = names.filter((name) => /^dist\/renderer\/.*\.js$/.test(name));
  assert(
    renderer.some((name) => read(name).includes('/me/panabot')),
    'missing desktop PanaBot route',
  );
  const embedded = 'dist/panabot-openbot/';
  assert(list.has(embedded + 'index.html'), 'missing embedded OpenBot renderer');
  assert.equal(
    read(embedded + 'OpenBot-revision.txt').trim(),
    openBotSource.revision,
    'unexpected embedded OpenBot revision',
  );
  const html = read(embedded + 'index.html');
  const scripts = [...html.matchAll(/src="\.\/(assets\/[^"]+\.js)"/g)].map((match) => match[1]);
  assert(
    scripts.length && scripts.every((script) => list.has(embedded + script)),
    'missing embedded OpenBot entry module',
  );
  assert(read(embedded + 'OpenBot-LICENSE.txt').includes('PolyForm'), 'missing renderer license');
  assert(
    read(embedded + 'OpenBot-NOTICE.txt').includes('Synthetify Labs'),
    'missing renderer notice',
  );
  assert(
    list.has(embedded + 'Arc-Pro-NOTICE.txt') &&
      read(embedded + 'Arc-Pro-NOTICE.txt').includes('https://uiarc.dev/license'),
    'missing Arc UI Pro notice',
  );
  const outsideAsar = readdirSync(resources, { recursive: true }).map((name) =>
    name.replaceAll('\\', '/'),
  );
  const forbidden = [...names, ...outsideAsar].filter((name) =>
    name
      .split('/')
      .some(
        (part) =>
          /^(?:\.git|\.panachat-deploy|open[-_]?bot|@openbot)$/i.test(part) ||
          /^\.env(?:$|\.(?!example(?:$|\.)))/i.test(part),
      ),
  );
  assert.deepEqual(
    forbidden,
    [],
    'unexpected source, configuration or vendor checkout in desktop package',
  );
  console.info(
    'Verified PanaBot controllers, native voice bridge, preload, desktop route, OpenBot renderer and notices.',
  );
}
