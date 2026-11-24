/** Drizzle skips undefined on update. A missing or cleared vector has no known model. */
export function modelForVector(
  vector: number[] | null | undefined,
  model: string | null | undefined,
) {
  if (vector === undefined) return undefined;
  return vector === null ? null : (model ?? null);
}
