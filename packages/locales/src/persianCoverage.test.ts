import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import resources from './default';

const loadPersian = (namespace: string): Record<string, string> =>
  JSON.parse(
    readFileSync(path.resolve(__dirname, '../../../locales/fa-IR', namespace + '.json'), 'utf8'),
  );

describe('Persian interface translations', () => {
  it('covers every key registered in the app, including lazy namespaces', () => {
    const missing = Object.entries(resources).flatMap(([namespace, entries]) => {
      const fa = loadPersian(namespace);
      return Object.keys(entries)
        .filter((key) => !Object.hasOwn(fa, key))
        .map((key) => namespace + '.' + key);
    });
    expect(missing).toEqual([]);
  });

  it('preserves dynamic values and never shows stale interpolation tokens', () => {
    // Legacy copy sometimes spells out the product name instead of interpolating it.
    const variables = (value: string) =>
      (value.match(/{{[^{}]+}}/g) ?? [])
        .filter((key) => key !== '{{appName}}' && key !== '{{cloudName}}')
        .sort();

    const mismatches = Object.entries(resources).flatMap(([namespace, entries]) => {
      const fa = loadPersian(namespace);
      return Object.entries(entries)
        .filter(
          ([key, value]) =>
            typeof value === 'string' &&
            variables(value).join() !== variables(fa[key] ?? '').join(),
        )
        .map(([key]) => namespace + '.' + key);
    });
    expect(mismatches).toEqual([]);
  });

  it('localizes assistant names, mode names and common actions', () => {
    for (const [namespace, keys] of Object.entries({
      chat: [
        'inbox.title',
        'connectAgent.create.stepAgentsInline',
        'connectAgent.create.stepConfirmInline',
        'connectAgent.create.switchDevice',
      ],
      common: ['cmdk.askLobeAI', 'messengerBanner.title'],
      memory: ['rules.title', 'tab.rules'],
      onboarding: [
        'modeSelection.lite.title',
        'modeSelection.pro.title',
        'telemetry.rows.privacy.title',
      ],
      setting: ['workspace.onboarding.step1.heading', 'workspace.wizard.step2.plans.pro'],
    })) {
      const fa = loadPersian(namespace);
      for (const key of keys) {
        const label = fa[key].replaceAll(/{{[^}]+}}/g, '');
        expect(label).toMatch(/[آ-ی]/);
        expect(label).not.toMatch(/[a-z]/i);
      }
    }
  });
});
