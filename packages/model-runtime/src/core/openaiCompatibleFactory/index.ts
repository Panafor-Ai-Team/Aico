// Stage 1 Compatibility Shim #4B: upstream renamed core/openaiCompatibleFactory -> core/openaiCompatible.
// Re-export so standalone Aico providers (e.g. cheapvibecode) stay untouched until Stage 2.
export * from '../openaiCompatible';
export type * from '../openaiCompatible';
