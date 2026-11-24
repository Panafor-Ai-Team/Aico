import { defineConfig } from './src/libs/next/config/define-config';

const isVercel = !!process.env.VERCEL_ENV;

const vercelConfig = {
  // Vercel serverless optimization: exclude musl binaries from all routes
  // Vercel uses Amazon Linux (glibc), not Alpine Linux (musl)
  // This saves ~16MB (sharp-musl) per serverless function
  outputFileTracingExcludes: {
    '*': [
      'node_modules/.pnpm/@img+sharp-libvips-*musl*',
      // Exclude SPA/desktop/mobile build artifacts from serverless functions
      'public/_spa/**',
      'dist/desktop/**',
      'dist/mobile/**',
      'apps/desktop/**',
      'packages/database/migrations/**',
      'packages/database/migrations-aico/**',
    ],
  },
};
const nextConfig = defineConfig({
  ...(isVercel ? vercelConfig : {}),
});

export default async function config(phase: string) {
  if (phase === 'phase-development-server' || phase === 'phase-production-build') {
    const { buildCalculatorWorker } = await import('./scripts/buildCalculatorWorker.cjs');
    buildCalculatorWorker();
  }
  return {
    ...nextConfig,
    outputFileTracingIncludes: {
      ...nextConfig.outputFileTracingIncludes,
      '*': [...(nextConfig.outputFileTracingIncludes?.['*'] ?? []), 'dist/calculator-worker.cjs'],
    },
  };
}
