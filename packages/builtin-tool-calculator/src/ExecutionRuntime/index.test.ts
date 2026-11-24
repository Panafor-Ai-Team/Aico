import nerdamer from 'nerdamer-prime/all';
import { expect, it } from 'vitest';

import { CalculatorExecutionRuntime } from './index';

const runtime = new CalculatorExecutionRuntime();

it('keeps custom units local to one server call', async () => {
  expect(
    (await runtime.calculate({ expression: 'createUnit("exampleunit", "2 m")' })).success,
  ).toBe(true);
  expect((await runtime.calculate({ expression: '5 exampleunit to m' })).success).toBe(false);
  expect((await runtime.calculate({ expression: '5 cm to m' })).content).toBe('0.05 m');
});

it('keeps symbolic history and user functions local to one calculation', async () => {
  await runtime.execute({ expression: 'calcmyfunc(x):=x+1' });
  await runtime.differentiate({ expression: 'x^2', variable: 'x' });
  expect((await runtime.execute({ expression: 'calcmyfunc(3)' })).content).toBe('3*calcmyfunc');
  expect(nerdamer.numExpressions()).toBe(0);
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

it('checks calculated dimensions before the matrix is allocated', async () => {
  for (const expression of [
    'size(zeros(n, n))',
    'size(ones([n, n]))',
    'size(identity(n))',
    'size(resize([1], [n, n]))',
    'size(random([n, n]))',
    'size(1:n^2)',
    'size(range("1:1:10201"))',
  ]) {
    const result = await runtime.evaluate({ expression, variables: { n: 101 } });
    expect(result).toMatchObject({ content: expect.stringContaining('10,000'), success: false });
  }
  expect((await runtime.calculate({ expression: 'sum(ones([3, 4]))' })).content).toBe('12');
  expect((await runtime.calculate({ expression: 'sum(1:2:5)' })).content).toBe('9');
  expect((await runtime.calculate({ expression: 'sum(range(5, 1, -1))' })).content).toBe('15');
});

it('bounds the number of operations in a numeric expression', async () => {
  const result = await runtime.calculate({
    expression: Array.from({ length: 300 }, () => '1').join('+'),
  });
  expect(result).toMatchObject({ content: expect.stringContaining('512 nodes'), success: false });
});

it('bounds the size of responses from otherwise valid input', async () => {
  const result = await runtime.sort({
    numbers: Array.from({ length: 1200 }, () => 1),
    precision: 80,
  });
  expect(result).toMatchObject({ content: 'Calculator result is too large', success: false });
});
