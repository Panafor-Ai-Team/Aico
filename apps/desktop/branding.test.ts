import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import config from './electron-builder.mjs';
import { getModuleFilesConfig } from './module-deps.config.mjs';
import { getNativeModulesFilesConfig } from './native-deps.config.mjs';
import packageJson from './package.json';

describe('desktop branding', () => {
  it('uses the Panachat identity and icons in the installer', () => {
    expect(packageJson.productName).toMatch(/^Panachat(?:-Beta|-Nightly)?$/);
    expect(config.appId).toBe('com.panafor.panachat');
    expect(config.mac.icon).toBe('build/Icon.icns');
    expect(config.win).toMatchObject({ executableName: 'Panachat', icon: 'build/icon.ico' });
    expect(config.protocols[0].schemes[0]).toMatch(/^panachat(?:-\w+)?$/);
  });

  it('matches the Linux window identity to the desktop entry for this release channel', () => {
    expect(config.extraMetadata?.desktopName).toBe(`${packageJson.name}.desktop`);
  });

  it('supplies the Linux icon theme with the logo at launcher and dock sizes', async () => {
    for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
      const file = new URL(`./${config.linux.icon}/${size}x${size}.png`, import.meta.url);
      const png = await readFile(file);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    }
  });

  it('uses the product logo on the native splash and offline pages', async () => {
    const [nativeLogo, productLogo, splash, offline] = await Promise.all([
      readFile(new URL('./resources/brand-icon.png', import.meta.url)),
      readFile(new URL('../../public/app-icons/icon-192x192.png', import.meta.url)),
      readFile(new URL('./resources/splash.html', import.meta.url), 'utf8'),
      readFile(new URL('./resources/error.html', import.meta.url), 'utf8'),
    ]);
    expect(nativeLogo.equals(productLogo)).toBe(true);
    for (const page of [splash, offline]) {
      expect(page).toContain('alt="Panachat"');
      expect(page).toContain('src="./brand-icon.png"');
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
