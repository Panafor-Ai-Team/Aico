import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Catalog identifiers are `[a-z0-9._-]`; anything else never touches the FS. */
const SAFE_IDENTIFIER = /^[\w.-]+$/;

const DEFAULT_DIR = '/app/skill-zips';

/**
 * Read a skill's ZIP from the flat archive directory (`{identifier}.zip`).
 *
 * The directory is mounted read-only from the host on purpose: the ~11 GB
 * catalog must not land in Postgres or object storage, so it never multiplies
 * the nightly backup.
 */
export async function readSkillZip(
  identifier: string,
  dir = process.env.SKILL_ZIP_DIR || DEFAULT_DIR,
): Promise<Buffer | undefined> {
  if (!SAFE_IDENTIFIER.test(identifier)) return undefined;

  try {
    return await readFile(path.join(dir, `${identifier}.zip`));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** One snapshot per identifier, served by the app's public download route. */
export const getCatalogDownloadUrl = (identifier: string) => {
  const base = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  return `${base}/market/skills/${encodeURIComponent(identifier)}/download`;
};

/** Share the same archive and missing-file handling with server-side installs. */
export const getSkillZipResponse = async (identifier: string) => {
  const zip = await readSkillZip(identifier);

  if (!zip) {
    return Response.json({ error: 'Skill archive not found' }, { status: 404 });
  }

  return new Response(new Uint8Array(zip), {
    headers: {
      'Content-Disposition': `attachment; filename="${identifier}.zip"`,
      'Content-Length': String(zip.length),
      'Content-Type': 'application/zip',
      // Catalog snapshots are immutable; skip re-reading the file per install.
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
};
