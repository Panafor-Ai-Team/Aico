import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = path.dirname(fileURLToPath(import.meta.url));
const resolveFromDesktop = createRequire(import.meta.url);
const pnpmHoistDir = path.join(desktopRoot, 'node_modules', '.pnpm', 'node_modules');

/**
 * Walk the installed dependency tree from each parent package. Resolving the
 * directory directly also works for packages that do not export package.json.
 */
function resolveDependencies(modules, options) {
  const packages = new Map();

  function visit(name, requireFromParent, optional) {
    if (packages.get(name)) return;

    // Query a subpath so npm packages sharing a Node built-in name (e.g. string_decoder)
    // also get the parent package's node_modules search paths.
    const searchPaths = [...requireFromParent.resolve.paths(`${name}/package.json`), pnpmHoistDir];
    const packageDir = searchPaths
      .map((directory) => path.join(directory, name))
      .find((directory) => fs.existsSync(path.join(directory, 'package.json')));

    if (!packageDir) {
      // Keep missing optional names external to Vite so its build remains portable.
      if (optional) {
        packages.set(name, undefined);
        return;
      }
      throw new Error(`Cannot resolve desktop runtime dependency ${name}`);
    }

    const realDir = fs.realpathSync(packageDir);
    packages.set(name, realDir);

    const manifestPath = path.join(realDir, 'package.json');
    const { dependencies = {}, optionalDependencies = {} } = JSON.parse(
      fs.readFileSync(manifestPath, 'utf8'),
    );
    const requireFromPackage = createRequire(manifestPath);

    for (const dep of Object.keys(dependencies)) {
      if (!Object.hasOwn(optionalDependencies, dep)) visit(dep, requireFromPackage, false);
    }

    if (!options.skipOptionalDependenciesFor?.has(name)) {
      for (const dep of Object.keys(optionalDependencies)) visit(dep, requireFromPackage, true);
    }
  }

  for (const name of modules) visit(name, resolveFromDesktop, false);
  return packages;
}

export function getDependenciesForModules(modules, options = {}) {
  return [...resolveDependencies(modules, options).keys()];
}

export function getModuleFilesConfig(modules, options = {}) {
  return [...resolveDependencies(modules, options)].flatMap(([name, directory]) =>
    directory
      ? [{ filter: ['**/*', '!**/*.map'], from: directory, to: `node_modules/${name}` }]
      : [],
  );
}
