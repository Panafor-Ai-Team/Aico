const path = require('node:path');
const { buildSync } = require('esbuild');

// A self-contained child process can run under both Next standalone and Hono.
function buildCalculatorWorker(outputDirectory = path.resolve('dist')) {
  buildSync({
    bundle: true,
    entryPoints: [
      path.resolve(__dirname, '../packages/builtin-tool-calculator/src/ExecutionRuntime/worker.ts'),
    ],
    format: 'cjs',
    outfile: path.join(outputDirectory, 'calculator-worker.cjs'),
    platform: 'node',
    target: 'node22',
    tsconfig: path.resolve(__dirname, '../tsconfig.json'),
  });
}

module.exports = { buildCalculatorWorker };
if (require.main === module) buildCalculatorWorker();
