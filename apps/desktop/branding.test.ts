import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import config from './electron-builder.mjs';
import { getModuleFilesConfig } from './module-deps.config.mjs';
import { getNativeModulesFilesConfig } from './native-deps.config.mjs';
import packageJson from './package.json';
import { buildShellStrings } from './scripts/buildShellStrings.mjs';

describe('desktop branding', () => {
  it('keeps upstream names out of every packaged desktop translation', async () => {
    const root = new URL('./resources/locales/', import.meta.url);
    for (const locale of await readdir(root, { withFileTypes: true })) {
      if (!locale.isDirectory()) continue;
      const dir = new URL(`${locale.name}/`, root);
      for (const file of await readdir(dir)) {
        if (!file.endsWith('.json')) continue;
        const strings = JSON.parse(await readFile(new URL(file, dir), 'utf8'));
        expect(Object.values(strings).join(' '), `${locale.name}/${file}`).not.toMatch(
          /\bLobe(?:Chat|Hub|AI)?\b/,
        );
      }
    }
  });

  it('ships up-to-date, localized startup copy without unresolved product names', async () => {
    const packaged = JSON.parse(
      await readFile(new URL('./shell/update/strings.json', import.meta.url), 'utf8'),
    );
    expect(packaged).toEqual(await buildShellStrings());
    for (const locale of ['en-US', 'fa-IR', 'fr-FR', 'zh-CN']) {
      expect(Object.keys(packaged[locale]).sort()).toEqual(Object.keys(packaged['en-US']).sort());
      expect(JSON.stringify(packaged[locale])).not.toMatch(/LobeHub|{{appName}}/);
    }
  });

  it('ships our mark in the shell and keeps recovery windows on the product brand', async () => {
    const load = (path: string) => readFile(new URL('./shell/' + path, import.meta.url), 'utf8');
    const page = await load('update/index.html');
    expect(page).toContain('brand-mark.svg');
    expect(config.files).toContain('resources/brand-icon.png');
    expect(config.files).toContain('resources/brand-mark.svg');
    for (const file of ['main.js', 'rescue/index.js', 'update/index.js', 'update/index.html']) {
      expect(await load(file)).not.toMatch(/\bLobe(?:Chat|Hub|AI)?\b/);
    }
  });

  it('loads the installer configuration through native Node ESM', () => {
    const script =
      "import config from './electron-builder.mjs'; if(!config.beforePack)process.exit(1)";
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: import.meta.dirname,
      stdio: 'pipe',
    });
  });
  it('ships both native drivers and defaults updates to the product repository', () => {
    expect(config.publish).toContainEqual({
      provider: 'github',
      owner: 'Panafor-Ai-Team',
      repo: 'Aico',
    });
    expect(config.win.extraResources).toContainEqual(
      expect.objectContaining({
        to: 'panabot-computer',
        filter: ['cua-driver.exe', 'cua-driver-uia.exe'],
      }),
    );
    expect(config.linux.extraResources).toContainEqual(
      expect.objectContaining({ to: 'panabot-computer', filter: ['cua-driver'] }),
    );
  });
  it('uses the Panachat identity and icons in the installer', () => {
    expect(packageJson.productName).toMatch(/^Panachat(?:-Beta|-Nightly)?$/);
    expect(config.appId).toBe('com.panafor.panachat');
    expect(config.linux.icon).toBe('build/icon.png');
    expect(config.mac.icon).toBe('build/Icon.icns');
    expect(config.win).toMatchObject({ executableName: 'Panachat', icon: 'build/icon.ico' });
    expect(config.protocols[0].schemes[0]).toMatch(/^panachat(?:-\w+)?$/);
  });

  it('uses the product logo on the native splash and offline pages', async () => {
    const [nativeLogo, productLogo, brandMark, splash, offline] = await Promise.all([
      readFile(new URL('./resources/brand-icon.png', import.meta.url)),
      readFile(new URL('../../public/app-icons/icon-192x192.png', import.meta.url)),
      readFile(new URL('./resources/brand-mark.svg', import.meta.url), 'utf8'),
      readFile(new URL('./resources/splash.html', import.meta.url), 'utf8'),
      readFile(new URL('./resources/error.html', import.meta.url), 'utf8'),
    ]);
    expect(nativeLogo.equals(productLogo)).toBe(true);
    expect(brandMark).toContain('viewBox="10 6 236 236"');
    expect(brandMark).toContain('prefers-color-scheme:dark');
    expect(brandMark).not.toContain('<rect');
    for (const page of [splash, offline]) {
      expect(page).toContain('alt="Panachat"');
      expect(page).toContain('src="./brand-mark.svg"');
      expect(page).not.toMatch(/\b(?:lobe(?:hub|chat)?|openrouter|cheapvibecode|cvc)\b/i);
    }
  });

  it('includes npm dependencies that share a name with a Node built-in', () => {
    expect(getModuleFilesConfig(['string_decoder'])).toContainEqual(
      expect.objectContaining({ to: 'node_modules/string_decoder' }),
    );
  });

  it('packages the installed platform binary for the embedded terminal', () => {
    const packageName = `@lydell/node-pty-${process.platform}-${process.arch}`;
    expect(getNativeModulesFilesConfig()).toContainEqual(
      expect.objectContaining({
        from: expect.stringContaining(packageName),
        to: `node_modules/${packageName}`,
      }),
    );
  });
});
