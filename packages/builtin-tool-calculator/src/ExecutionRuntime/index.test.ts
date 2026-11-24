import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { buildCalculatorWorker } from '../../../../scripts/buildCalculatorWorker.cjs';
import { CalculatorExecutionRuntime } from './index';

const runtime = new CalculatorExecutionRuntime();
const tmp = mkdtempSync(path.join(tmpdir(), 'calculator-test-'));

beforeAll(() => {
  buildCalculatorWorker(path.join(tmp, 'dist'));
  vi.spyOn(process, 'cwd').mockReturnValue(tmp);
});
afterAll(() => {
  vi.restoreAllMocks();
  rmSync(tmp, { force: true, recursive: true });
});

it('keeps custom units local to one server call', async () => {
  expect(
    (await runtime.calculate({ expression: 'createUnit("exampleunit", "2 m")' })).success,
  ).toBe(true);
  expect((await runtime.calculate({ expression: '5 exampleunit to m' })).success).toBe(false);
  expect((await runtime.calculate({ expression: '5 cm to m' })).content).toBe('0.05 m');
}, 20_000);

it('terminates a worker that does not return before its deadline', async () => {
  const stalled = mkdtempSync(path.join(tmpdir(), 'calculator-stalled-'));
  mkdirSync(path.join(stalled, 'dist'));
  writeFileSync(
    path.join(stalled, 'dist/calculator-worker.cjs'),
    'process.on("message", () => {});',
  );
  vi.mocked(process.cwd).mockReturnValue(stalled);
  vi.useFakeTimers();
  try {
    const calculation = runtime.execute({ expression: '1' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await calculation).toMatchObject({ content: 'Calculation timed out', success: false });
  } finally {
    vi.useRealTimers();
    vi.mocked(process.cwd).mockReturnValue(tmp);
    rmSync(stalled, { force: true, recursive: true });
  }
});

it('rejects oversized numeric and symbolic input', async () => {
  const expression = ' '.repeat(17000) + '1';
  expect((await runtime.calculate({ expression })).success).toBe(false);
  expect((await runtime.execute({ expression })).success).toBe(false);
  expect(await runtime.execute({ expression: 'π'.repeat(8200) })).toMatchObject({
    content: 'Calculator input exceeds 16 KiB',
    success: false,
  });
});
