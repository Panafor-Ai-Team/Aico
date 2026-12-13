// The disposable PR database has no skill_catalog and Market's list requires
// credentials. Seed a small sample from public detail and archive endpoints.
// Only the runner sees the downloaded files. Never execute their contents.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const identifiers = [
  'anthropics-skills-algorithmic-art',
  'anthropics-skills-doc-coauthoring',
  'anthropics-skills-frontend-design',
  'anthropics-skills-mcp-builder',
  'anthropics-skills-skill-creator',
  'anthropics-skills-theme-factory',
  'anthropics-skills-web-artifacts-builder',
  'anthropics-skills-webapp-testing',
  'openai-skills-aspnet-core',
  'openai-skills-develop-web-game',
  'openai-skills-doc',
  'openai-skills-figma',
  'openai-skills-figma-implement-design',
  'openai-skills-gh-address-comments',
  'openai-skills-gh-fix-ci',
  'openai-skills-jupyter-notebook',
  'openai-skills-notion-meeting-intelligence',
  'openai-skills-pdf',
  'openai-skills-playwright',
  'openai-skills-spreadsheet',
];

const directory = process.argv[2];
await mkdir(directory, { recursive: true });

async function loadSkill(identifier) {
  const url = `https://market.lobehub.com/api/v1/skills/${identifier}`;
  const signal = AbortSignal.timeout(8000);
  const detail = await fetch(url, { signal });
  if (!detail.ok) return;

  const skill = await detail.json();
  if (skill.identifier !== identifier || !skill.content || !skill.category) return;

  const download = await fetch(`${url}/download`, { signal });
  if (!download.ok) return;
  const bytes = Buffer.from(await download.arrayBuffer());
  if (bytes.length < 4 || bytes.readUInt32BE(0) !== 0x504b0304) return;

  await writeFile(path.join(directory, `${identifier}.zip`), bytes);

  return {
    author: skill.author,
    category: skill.category,
    content: skill.content,
    description: skill.description,
    github: skill.github,
    identifier,
    installs: skill.installCount ?? 0,
    manifest: skill.manifest,
    name: skill.name,
    repo: skill.github?.fullName ?? skill.repository,
    resources: skill.resources,
    stars: skill.github?.stars ?? 0,
    updated_at: skill.updatedAt,
    version: skill.version,
  };
}

const rows = [];
for (let i = 0; i < identifiers.length; i += 4) {
  const batch = await Promise.allSettled(identifiers.slice(i, i + 4).map(loadSkill));
  for (const result of batch) {
    if (result.status === 'fulfilled' && result.value) rows.push(result.value);
  }
}

// One unavailable skill must not block the rest of the preview. An empty
// script leaves the normal fresh-install fallback intact during an outage.
console.error(`Prepared ${rows.length}/${identifiers.length} preview skills`);
if (rows.length > 0) {
  // Encode the JSON so neither Markdown nor psql metacommands can become SQL.
  const payload = Buffer.from(JSON.stringify(rows)).toString('base64');
  process.stdout.write(`
    CREATE TABLE IF NOT EXISTS skill_catalog AS
    SELECT * FROM jsonb_to_recordset(convert_from(decode('${payload}', 'base64'), 'UTF8')::jsonb)
      AS skills(identifier text, name text, description text, category text, content text,
        repo text, stars integer, installs integer, version text, updated_at text,
        manifest jsonb, resources jsonb, author jsonb, github jsonb);
  `);
}
