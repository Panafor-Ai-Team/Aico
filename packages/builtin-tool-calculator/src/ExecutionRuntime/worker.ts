import type { BuiltinToolResult } from '@lobechat/types';

import { calculatorExecutor } from '../executor';
import type { CalculatorApiNameType } from '../types';

process.once('message', async ({ api, args }: { api: CalculatorApiNameType; args: unknown }) => {
  if (!calculatorExecutor.hasApi(api)) throw new Error('Unknown calculator operation');
  const calculate = calculatorExecutor[api] as (input: unknown) => Promise<BuiltinToolResult>;
  const result = await calculate(args);
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 128 * 1024) {
    throw new Error('Calculator result is too large');
  }
  process.send!(result);
});
