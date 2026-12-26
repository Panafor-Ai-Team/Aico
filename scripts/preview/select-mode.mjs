import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Only the web/mobile SPA is rebuilt. Shared packages, server-rendered routes,
// auth, workers, build config and unknown paths must use the full image.
export function previewMode(paths, { draft, forceFull, sameRepo }) {
  if (!draft || forceFull || !sameRepo || !paths.length) return 'full';
  // Shared components can also be bundled by the separate auth, share and
  // workbench entries. Expand this list only for web/mobile-only features.
  const feature =
    /^src\/features\/(?:OrgWorkspace|OrgReporting|OrgAssistants|OrgAdmin|HomeSidebar|HomeLayout|NavPanel|MobileHome)\/[^\n]+\.(?:tsx?|css)$/;
  const route = /^src\/routes\/\((?:main|mobile)\)\/[^\n]+\.tsx$/;
  const docs = /^panachat-docs\/[^\n]+\.md$/;
  const ui = paths.filter((path) => !docs.test(path));
  return ui.length && ui.every((path) => feature.test(path) || route.test(path)) ? 'fast' : 'full';
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { BASE_SHA, DRAFT, FORCE_FULL, SAME_REPO } = process.env;
  // Compare the checked-out merge tree against its actual first parent. Avoid
  // API pagination and include both sides of renames, even for unusual names.
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  if (git('rev-parse', 'HEAD^1').trim() !== BASE_SHA) throw new Error('Unexpected PR base');
  const paths = git('diff', '--no-renames', '--name-only', '-z', BASE_SHA, 'HEAD').split('\0');
  paths.pop();
  console.log(
    previewMode(paths, {
      draft: DRAFT === 'true',
      forceFull: FORCE_FULL !== 'false',
      sameRepo: SAME_REPO === 'true',
    }),
  );
}
