import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { Arch } from 'electron-builder';

import { getExternalRuntimeModulesFilesConfig } from './external-runtime-deps.config.mjs';
import { getAsarUnpackPatterns, getNativeModulesFilesConfig } from './native-deps.config.mjs';
import { preparePanabotComputer } from './scripts/preparePanabotComputer.mjs';
import { verifyFontListSignature } from './scripts/verifyFontListSigning.mjs';
import { verifyPanabotPackage } from './scripts/verifyPanabotPackage.mjs';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const packageJSON = JSON.parse(await fs.readFile(path.join(__dirname, 'package.json'), 'utf8'));

const branding = JSON.parse(
  await fs.readFile(path.join(__dirname, 'src/common/branding.json'), 'utf8'),
);
const channel = process.env.UPDATE_CHANNEL || 'stable';
const arch = os.arch();
const hasAppleCertificate = Boolean(process.env.CSC_LINK);

// 自定义更新服务器 URL (用于 stable 频道)
const updateServerUrl = process.env.UPDATE_SERVER_URL;

console.info(`🚄 Build Version ${packageJSON.version}, Channel: ${channel}`);
console.info(`🏗️ Building for architecture: ${arch}`);

// Strip trailing channel path from URL for re-appending the correct channel
// Handles both base URL (https://cdn.example.com) and legacy URL with channel (https://cdn.example.com/stable)
const stripChannelSuffix = (url) => url.replace(/\/(stable|nightly|canary|beta)\/?$/, '');

// 根据 channel 配置 publish provider
// - 所有渠道 + UPDATE_SERVER_URL: 使用 generic (S3)
// - 无 UPDATE_SERVER_URL: 回退到 GitHub (本地开发)
const getPublishConfig = () => {
  // Beta and nightly are legacy labels. The updater exposes stable and canary.
  const channelPath = channel === 'beta' ? 'canary' : channel === 'nightly' ? 'stable' : channel;

  if (updateServerUrl) {
    const baseUrl = stripChannelSuffix(updateServerUrl);
    const fullUrl = `${baseUrl}/${channelPath}`;
    console.info(`📦 ${channelPath} channel: Using generic provider (${fullUrl})`);
    return [
      {
        provider: 'generic',
        url: fullUrl,
      },
    ];
  }

  // Without UPDATE_SERVER_URL, releases are published to GitHub Releases on the Panachat repo.
  // Keep in sync with GITHUB_UPDATE_REPO in src/main/modules/updater/configs.ts.
  console.info(`📦 ${channelPath} channel: No UPDATE_SERVER_URL, using GitHub provider`);
  return [
    {
      ...branding.repository,
      provider: 'github',
    },
  ];
};

// https://www.electron.build/code-signing-mac#how-to-disable-code-signing-during-the-build-process-on-macos
if (!hasAppleCertificate) {
  // Disable auto discovery to keep electron-builder from searching unavailable signing identities
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  console.info('⚠️ Apple certificate link not found, macOS artifacts will be unsigned.');
}

const protocolScheme = channel === 'stable' ? branding.scheme : `${branding.scheme}-${channel}`;

/**
 * @type {import('electron-builder').Configuration}
 * @see https://www.electron.build/configuration
 */
const config = {
  beforePack: async (context) => {
    if (['win32', 'linux'].includes(context.electronPlatformName)) {
      await preparePanabotComputer(__dirname, context.electronPlatformName, Arch[context.arch]);
    }
    // agent-browser is no longer bundled in the installer — BinaryManager
    // lazily downloads it on first use into the per-user cache dir. See
    // apps/desktop/src/main/modules/binaries/agentBrowserBinaries.ts.

    // Build and copy CLI bundle for embedding
    console.info('📦 Building CLI for embedding...');
    execSync('npm run build:cli', { stdio: 'inherit', cwd: __dirname });
    const cliSrc = path.resolve(__dirname, '../cli/dist/index.js');
    const cliDest = path.resolve(__dirname, 'resources/bin/panachat-cli.js');
    await fs.mkdir(path.dirname(cliDest), { recursive: true });
    await fs.copyFile(cliSrc, cliDest);

    // Write a minimal package.json next to the CLI bundle so that
    // createRequire('../package.json') resolves correctly in the packaged app.
    // The CLI script lives at Resources/bin/panachat-cli.js, so '../package.json'
    // resolves to Resources/package.json.
    const { version } = JSON.parse(
      await fs.readFile(path.resolve(__dirname, '../cli/package.json'), 'utf8'),
    );
    await fs.writeFile(
      path.resolve(__dirname, 'resources/cli-package.json'),
      JSON.stringify({
        name: `${branding.scheme}-desktop-cli`,
        productName: branding.name,
        productSite: branding.site,
        type: 'module',
        version,
      }),
    );
    console.info('✅ CLI bundle copied to resources/bin/panachat-cli.js');
  },
  afterPack: verifyPanabotPackage,
  afterSign: verifyFontListSignature,
  appId: branding.appId,
  appImage: {
    artifactName: '${productName}-${version}.${ext}',
  },

  // Only explicitly selected native binaries should live outside app.asar.
  asar: {
    smartUnpack: false,
  },

  // Native modules must be unpacked from asar to work correctly
  asarUnpack: getAsarUnpackPatterns(),

  detectUpdateChannel: true,

  directories: {
    buildResources: 'build',
    output: 'release',
  },

  dmg: {
    artifactName: '${productName}-${version}-${arch}.${ext}',
    background: 'resources/dmg.png',
    contents: [
      { type: 'file', x: 150, y: 240 },
      { type: 'link', path: '/Applications', x: 450, y: 240 },
    ],
    iconSize: 80,
    window: {
      height: 400,
      width: 600,
    },
  },

  electronDownload: {
    mirror: 'https://npmmirror.com/mirrors/electron/',
  },
  // Electron uses underscores for macOS .lproj directories and hyphens for
  // Windows/Linux locale packs. Keep the English variants on every platform.
  electronLanguages: ['en', 'en_GB', 'en_US', 'en-GB', 'en-US'],

  files: [
    'dist',
    'resources',
    'dist/renderer/**/*',
    'dist/panabot-openbot/**/*',
    '!resources/bin',
    '!resources/cli-package.json',
    '!resources/locales',
    '!resources/dmg.png',
    // Exclude all node_modules first
    '!node_modules',
    // Then explicitly include native modules using object form (handles pnpm symlinks)
    ...getNativeModulesFilesConfig(),
    // Include non-native runtime modules that are intentionally externalized from Vite.
    ...getExternalRuntimeModulesFilesConfig(),
  ],
  generateUpdatesFilesForAllChannels: true,
  linux: {
    category: 'Utility',
    extraResources: [
      {
        from: 'build/panabot-computer/linux-${arch}',
        to: 'panabot-computer',
        filter: ['cua-driver'],
      },
      { from: 'resources/panabot/Cua-LICENSE.md', to: 'panabot-computer/LICENSE.md' },
    ],
    icon: 'build/icon.png',
    maintainer: 'Panafor AI Team',
    target: ['AppImage', 'snap', 'deb', 'rpm', 'tar.gz'],
  },
  mac: {
    binaries: ['Contents/Resources/app.asar.unpacked/node_modules/font-list/libs/darwin/fontlist'],
    compression: 'maximum',
    entitlementsInherit: 'build/entitlements.mac.plist',
    extendInfo: {
      CFBundleURLTypes: [
        {
          CFBundleURLName: `${branding.name} Protocol`,
          CFBundleURLSchemes: [protocolScheme],
        },
      ],
      NSAppleEventsUsageDescription:
        'Application needs to control System Settings to help you grant Full Disk Access automatically.',
      NSCameraUsageDescription: "Application requests access to the device's camera.",
      NSDocumentsFolderUsageDescription:
        "Application requests access to the user's Documents folder.",
      NSDownloadsFolderUsageDescription:
        "Application requests access to the user's Downloads folder.",
      NSMicrophoneUsageDescription: "Application requests access to the device's microphone.",
      NSScreenCaptureUsageDescription:
        'Application requests access to record and analyze screen content for AI assistance.',
    },
    gatekeeperAssess: false,
    icon: 'build/Icon.icns',
    hardenedRuntime: hasAppleCertificate,
    notarize: hasAppleCertificate,
    ...(hasAppleCertificate ? {} : { identity: null }),
    target: [
      { arch: [arch === 'arm64' ? 'arm64' : 'x64'], target: 'dmg' },
      { arch: [arch === 'arm64' ? 'arm64' : 'x64'], target: 'zip' },
    ],
  },
  npmRebuild: true,
  nsis: {
    allowToChangeInstallationDirectory: true,
    artifactName: '${productName}-${version}-setup.${ext}',
    createDesktopShortcut: 'always',
    installerHeader: './build/nsis-header.bmp',
    installerSidebar: './build/nsis-sidebar.bmp',
    oneClick: false,
    shortcutName: '${productName}',
    uninstallDisplayName: '${productName}',
    uninstallerSidebar: './build/nsis-sidebar.bmp',
  },
  protocols: [
    {
      name: `${branding.name} Protocol`,
      schemes: [protocolScheme],
    },
  ],
  publish: getPublishConfig(),

  // Release notes 配置
  // 可以通过环境变量 RELEASE_NOTES 传入，或从文件读取
  // 这会被写入 latest-mac.yml / latest.yml 中，供 generic provider 使用
  releaseInfo: {
    releaseNotes: process.env.RELEASE_NOTES || undefined,
  },

  extraResources: [
    { filter: ['panachat-cli.js'], from: 'resources/bin', to: 'bin' },
    { from: 'resources/cli-package.json', to: 'package.json' },
    // Local Sandbox helper binaries. The sandbox spawns these by path, so they
    // must be real files — not entries inside app.asar, and not something the
    // user is expected to install separately.
    //
    // Shipped as a resource rather than by externalizing
    // `@anthropic-ai/sandbox-runtime`: its JavaScript bundles into the main
    // process perfectly well, and making it a production dependency instead
    // drags four transitive packages into electron-builder's node_modules
    // traversal, which pnpm's layout does not satisfy (`@pondwader/socks5-server
    // not found`). Only the binaries need to exist on disk.
    {
      from: 'node_modules/@anthropic-ai/sandbox-runtime/vendor',
      to: 'sandbox-runtime/vendor',
    },
    // Carried alongside the binaries so the staging directory stays keyed on the
    // backend's real version. Without it the version lookup falls back to the
    // binary's size — which still works, but would defeat the per-version
    // isolation in exactly the case it exists for: an installed app being
    // updated.
    {
      from: 'node_modules/@anthropic-ai/sandbox-runtime/package.json',
      to: 'sandbox-runtime/package.json',
    },
  ],

  win: {
    extraResources: [
      {
        from: 'build/panabot-computer',
        to: 'panabot-computer',
        filter: ['cua-driver.exe', 'cua-driver-uia.exe'],
      },
      { from: 'resources/panabot/Cua-LICENSE.md', to: 'panabot-computer/LICENSE.md' },
    ],
    executableName: branding.name,
    icon: 'build/icon.ico',
  },
};

export default config;
