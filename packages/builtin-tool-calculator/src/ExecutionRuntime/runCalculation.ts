import { fork } from 'node:child_process';
import path from 'node:path';

import type { BuiltinToolResult } from '@lobechat/types';

import type { CalculatorApiNameType } from '../types';

const MAX_ACTIVE = 4;
let active = 0;

export async function runCalculation(
  api: CalculatorApiNameType,
  args: unknown,
): Promise<BuiltinToolResult> {
  if (Buffer.byteLength(JSON.stringify(args), 'utf8') > 16 * 1024) {
    throw new Error('Calculator input exceeds 16 KiB');
  }
  if (active >= MAX_ACTIVE) throw new Error('Calculator is busy, try again shortly');
  const child = fork(path.resolve('dist/calculator-worker.cjs'), [], {
    // The worker only needs the IPC channel and Node's executable.
    env: Object.create(null),
    execArgv: ['--max-old-space-size=96'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  active++;
  try {
    return await new Promise<BuiltinToolResult>((accept, reject) => {
      const deadline = setTimeout(() => reject(new Error('Calculation timed out')), 5000);
      child.once('exit', () => {
        clearTimeout(deadline);
        reject(new Error('Calculator stopped before returning a result'));
      });
      child.once('error', (error) => {
        clearTimeout(deadline);
        reject(error);
      });
      child.once('message', (result) => {
        clearTimeout(deadline);
        accept(result as BuiltinToolResult);
      });
      child.send({ api, args }, (error) => {
        if (error) reject(error);
      });
    });
  } finally {
    child.kill('SIGKILL');
    active--;
  }
}
