import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import type { PanabotModel } from '../src/common/panabot/contracts';
import { pickAvailableModel, resolveAvailableModelSelection } from './modelSelection';

const models: PanabotModel[] = [
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', provider: 'anthropic' },
  {
    id: 'glm-5.3-flash',
    label: 'GLM-5.3 Flash',
    provider: 'z-ai',
    reasoningEfforts: ['low', 'medium', 'high'],
  },
];

describe('panabot modelSelection', () => {
  it('prefers the default managed model when available, otherwise falls back to the first model', () => {
    expect(pickAvailableModel(models)?.id).toBe('glm-5.3-flash');
    expect(pickAvailableModel([models[0]])?.id).toBe('claude-sonnet-5');
    expect(pickAvailableModel([])).toBeUndefined();
  });

  it('automatically switches an unavailable or removed model to an available one', () => {
    expect(
      resolveAvailableModelSelection({ model: 'removed-model', reasoningEffort: 'high' }, models),
    ).toEqual({
      model: 'glm-5.3-flash',
      reasoningEffort: 'high',
    });

    expect(
      resolveAvailableModelSelection({ model: 'removed-model', reasoningEffort: 'high' }, [
        models[0],
      ]),
    ).toEqual({
      model: 'claude-sonnet-5',
      reasoningEffort: undefined,
    });
  });

  it('keeps an already-available model selection untouched', () => {
    const current = { model: 'claude-sonnet-5' };
    expect(resolveAvailableModelSelection(current, models)).toBe(current);
  });

  it('uses Solid 2.0 two-argument createEffect(compute, effect) across panabot-openbot', () => {
    const dir = import.meta.dirname;
    const singleArgCalls: string[] = [];

    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
      if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) continue;
      const source = readFileSync(path.join(dir, file), 'utf8');
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'createEffect' &&
          node.arguments.length < 2
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
          singleArgCalls.push(`${file}:${line + 1}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(singleArgCalls).toEqual([]);
  });
});
