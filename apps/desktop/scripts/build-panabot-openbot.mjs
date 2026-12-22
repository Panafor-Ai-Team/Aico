import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const desktop = path.resolve(import.meta.dirname, '..');
const { repository, revision } = JSON.parse(
  readFileSync(path.join(desktop, 'panabot-openbot', 'source.json'), 'utf8'),
);
const source = path.join(desktop, '.cache', 'panabot-openbot', revision);
const entry = path.join(source, 'panabot-openbot');
const output = path.join(desktop, 'dist', 'panabot-openbot');

const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: source, stdio: 'inherit', ...options });

mkdirSync(source, { recursive: true });
const sourceMarker = path.join(source, '.panabot-revision');
if (!existsSync(sourceMarker)) {
  run('git', ['init', '--quiet']);
  run('git', [
    'fetch',
    '--no-tags',
    '--depth=1',
    process.env.PANABOT_OPENBOT_SOURCE || repository,
    revision,
  ]);
  run('git', ['checkout', '--quiet', '--detach', revision]);
  writeFileSync(sourceMarker, revision);
} else if (readFileSync(sourceMarker, 'utf8') !== revision) {
  throw new Error('Unexpected OpenBot source revision.');
}
const checkedOut = run('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim();
if (checkedOut !== revision) throw new Error('Unexpected checkout for the OpenBot renderer.');

const installMarker = path.join(source, '.panabot-dependencies-ready');
const vite = path.join(source, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(installMarker) || !existsSync(vite)) {
  const install = [
    'install',
    '--frozen-lockfile',
    '--ignore-scripts',
    '--filter',
    'openbot',
    '--filter',
    '@openbot/ui',
    '--filter',
    '@openbot/contracts',
    '--filter',
    '@openbot/i18n',
    '--filter',
    '@openbot/brand',
    '--filter',
    '@openbot/team-client',
    '--filter',
    '@openbot/user-errors',
  ];
  const cached = spawnSync('bun', [...install, '--offline'], { cwd: source, stdio: 'ignore' });
  if (cached.status !== 0) run('bun', install);
  writeFileSync(installMarker, revision);
}

rmSync(entry, { force: true, recursive: true });
cpSync(path.join(desktop, 'panabot-openbot'), entry, { recursive: true });
// Share the calendar calculations and reply parsing with the desktop runtime.
for (const sharedModule of [
  path.join('src', 'main', 'modules', 'panabot', 'repositorySchedule.ts'),
  path.join('src', 'common', 'panabot', 'attachmentLimits.json'),
  path.join('src', 'common', 'panabot', 'defaultSkills.ts'),
  path.join('src', 'common', 'panabot', 'portrait.ts'),
  path.join('src', 'common', 'panabot', 'responseText.ts'),
]) {
  const target = path.join(source, sharedModule);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(path.join(desktop, sharedModule), target);
}
cpSync(path.resolve(desktop, '../../public/fonts/vazirmatn'), path.join(entry, 'vazirmatn'), {
  recursive: true,
});
// The source cache is disposable. Restore only the patched donor components before applying
// the current host adapters so consecutive builds cannot retain a stale patch.
run('git', [
  'restore',
  '--source=HEAD',
  '--worktree',
  '--',
  'packages/ui/src/content-direction.ts',
  'packages/ui/src/features/agents/AgentAvatar.tsx',
  'packages/ui/src/features/conversation/AgentChatEmptyState.tsx',
  'packages/ui/src/features/conversation/ConversationHeader.tsx',
  'packages/ui/src/features/conversation/MarkdownMessageText.tsx',
  'packages/ui/src/features/conversation/threads/AgentThreadView.tsx',
  'packages/ui/src/features/window/PageRail.tsx',
  'packages/ui/src/text.tsx',
]);
run('git', ['apply', path.join(entry, 'openbot-host.patch')]);
// Compile the React components together before Solid processes the guest.
run('bun', ['build', 'reactGuest.ts', '--target=browser', '--production', '--outdir', entry], {
  cwd: path.join(desktop, 'panabot-openbot'),
});
run(process.execPath, [vite, 'build', '--config', path.join(entry, 'vite.config.mts')], {
  env: { ...process.env, PANABOT_EMBEDDED_OUTPUT: output },
});
cpSync(
  path.resolve(desktop, '../../public/images/aico/pi-token.webp'),
  path.join(output, 'assets', 'pi-token.webp'),
);
for (const name of ['LICENSE', 'NOTICE']) {
  cpSync(path.join(source, name), path.join(output, `OpenBot-${name}.txt`));
}
writeFileSync(path.join(output, 'OpenBot-revision.txt'), revision + '\n');
cpSync(
  path.join(entry, 'arc-model-picker', 'Arc-Pro-NOTICE.txt'),
  path.join(output, 'Arc-Pro-NOTICE.txt'),
);
