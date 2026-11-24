// These two shipped SQL files contain only optional pg_search setup. Match the
// whole file so mixed migrations and later edits still run transactionally.
const optionalPgSearchHashes = new Set([
  'f5ff69f21db850b260ca8f3be5e615b78a7425fb030d0ca42a963e9d0c0e0f91', // 0090_enable_pg_search
  'ae390b474eaaacfc943db4762348aac5bbc7a87af1bcdf99737719d04fd7e7bc', // 0093_add_bm25_indexes_with_icu
]);

export const isOptionalPgSearchMigration = (migration: { hash: string }): boolean =>
  optionalPgSearchHashes.has(migration.hash);

export const isPgSearchUnavailableError = (error: unknown): boolean => {
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message);
  const cause = (error as { cause?: unknown })?.cause;
  if (cause instanceof Error) parts.push(cause.message);
  else if (typeof cause === 'string') parts.push(cause);

  const combined = parts.join(' ').toLowerCase();
  if (!combined.includes('pg_search')) return false;

  return (
    combined.includes('deprecated') ||
    combined.includes('not available') ||
    combined.includes('not allowed') ||
    combined.includes('could not open') ||
    combined.includes('does not exist') ||
    combined.includes('is not available')
  );
};
