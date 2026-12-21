import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Keep generator inputs independent of process.env and of the runtime schema barrel.
// Drizzle resolves paths from cwd. The drift probe also runs from a temporary config.
export const schemaFiles = (root: string) => {
  const main: string[] = [];
  const aico: string[] = [];
  const tables = new Set<string>();
  const directory = path.join(root, 'packages/database/src/schemas');

  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (
      !entry.isFile() ||
      !entry.name.endsWith('.ts') ||
      /\.(test|spec|fixture|d)\.ts$/.test(entry.name)
    )
      continue;
    const file = path.join(entry.parentPath, entry.name);
    const parts = path.relative(directory, file).split(path.sep);
    if (parts.some((part) => ['__tests__', '__fixtures__', 'fixtures'].includes(part))) continue;
    if (parts.length === 1 && ['aicoOrganization.ts', 'index.ts'].includes(entry.name)) continue;

    if (parts[0] !== 'aico') {
      main.push(file);
      continue;
    }
    if (entry.name === 'index.ts') continue;
    const source = readFileSync(file, 'utf8');
    const declarations = [
      ...source.matchAll(/^export\s+const\s+\w+\s*=\s*pgTable\(\s*['"]([\w]+)['"]/gm),
    ];
    if (!declarations.length) continue;
    for (const [, table] of declarations) {
      if (tables.has(table)) throw new Error(`Duplicate Aico table: ${table}`);
      tables.add(table);
    }
    aico.push(file);
  }
  if (!aico.length) throw new Error('No Aico schema declarations found');
  return { aico: aico.sort(), main: main.sort(), tables: [...tables].sort() };
};
