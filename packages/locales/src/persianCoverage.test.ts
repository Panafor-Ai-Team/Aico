import { readFileSync } from 'node:fs';
import path from 'node:path';

import { getLocalizedBrandingInboxName } from '@lobechat/const';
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
        .filter(
          (key) =>
            key !== '{{appName}}' &&
            key !== '{{shortName}}' &&
            key !== '{{inboxName}}' &&
            key !== '{{cloudName}}',
        )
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
      memory: ['rules.title', 'tab.rules', 'persona.title'],
      onboarding: [
        'modeSelection.lite.title',
        'modeSelection.pro.title',
        'telemetry.rows.privacy.title',
      ],
      setting: ['workspace.onboarding.step1.heading', 'workspace.wizard.step2.plans.pro'],
    })) {
      const fa = loadPersian(namespace);
      for (const key of keys) {
        const label = fa[key]
          .replaceAll('{{inboxName}}', getLocalizedBrandingInboxName('fa-IR'))
          .replaceAll(/{{[^}]+}}/g, '');
        expect(label).toMatch(/[آ-ی]/);
        expect(label).not.toMatch(/[a-z]/i);
      }
    }
  });

  it('covers desktop shell locales in Persian and French', () => {
    const desktopLocalesDir = path.resolve(__dirname, '../../../apps/desktop/resources/locales');
    const desktopDefaultDir = path.resolve(
      __dirname,
      '../../../apps/desktop/src/main/locales/default',
    );
    for (const file of ['common', 'dialog', 'menu']) {
      const tsSource = readFileSync(path.join(desktopDefaultDir, `${file}.ts`), 'utf8');
      const englishKeys = [...tsSource.matchAll(/['"]([a-zA-Z0-9_.-]+)['"]\s*:/g)].map((m) => m[1]);
      for (const locale of ['en', 'fa-IR', 'fr-FR']) {
        const localized = JSON.parse(
          readFileSync(path.join(desktopLocalesDir, locale, `${file}.json`), 'utf8'),
        );
        const missing = englishKeys.filter((key) => !Object.hasOwn(localized, key));
        expect(missing, `${locale}/${file}.json`).toEqual([]);
      }
    }
  });

  it('guards against recurring Persian mistranslations in core namespaces', () => {
    const ui = loadPersian('ui');
    expect(ui['agentAvatar.shape.star']).toBe('ستاره');
    expect(ui['agentAvatar.shapes']).toBe('شکل‌ها');
    expect(ui['comparisonTable.feature']).toBe('ویژگی');

    const editor = loadPersian('editor');
    for (const key of [
      'table.insertColumnLeft',
      'table.insertColumnRight',
      'table.insertRowAbove',
      'table.insertRowBelow',
    ]) {
      expect(editor[key], `editor.${key}`).not.toContain('{{count}}');
    }

    const chat = loadPersian('chat');
    expect(chat['taskDetail.runtimeConfig.source.task']).not.toContain('لغو');
    expect(chat['workingPanel.pr.section.commits']).not.toContain('تعهد');

    const file = loadPersian('file');
    expect(file['pageEditor.menu.export']).not.toContain('صادرات');
    expect(file['tab.artifacts']).not.toContain('مصنوعات');

    const plugin = loadPersian('plugin');
    expect(plugin['builtins.shellCommand.commit']).not.toBe('تعهد');

    const components = loadPersian('components');
    expect(components['ModelSwitchPanel.detail.rating.modal.rules.sources']).not.toContain(
      'دستیاریت',
    );
    expect(components['ModelSwitchPanel.detail.rating.modal.rules.sources']).not.toContain(
      'تحلیل مصنوعی',
    );
    expect(components['ModelSwitchPanel.detail.pricing.suffix.song']).not.toBe('/song');

    const auth = loadPersian('auth');
    expect(auth['stats.welcome']).toContain('<span>{{days}}</span>');

    const subscription = loadPersian('subscription');
    expect(subscription['plansModal.fileStorageLimit.desc']).toContain('<1>');
    expect(subscription['plansModal.fileStorageLimit.desc']).toContain('</1>');

    const strayLeaks = Object.keys(resources).flatMap((namespace) => {
      const fa = loadPersian(namespace);
      return Object.entries(fa)
        .filter(
          ([, value]) =>
            typeof value === 'string' &&
            (/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(value) ||
              /\bAjan\b/.test(value) ||
              /(?:لاب|لوب)(?:‌| )?(?:هاب|چت)/.test(value) ||
              /سیستم‌دستیار|مدیردستیار|مدستیارات|درخواست(?:‌| )?های? کشش|اعلان‌های فشاری|دستیارهای دستیار/.test(
                value,
              )),
        )
        .map(([key]) => `${namespace}.${key}`);
    });
    expect(strayLeaks).toEqual([]);
  });

  it('never renders stale or undeclared interpolation placeholders in French locales', () => {
    const extractVars = (value: string) =>
      [...new Set(value.match(/{{[^{}]+}}/g) ?? [])].filter(
        (key) =>
          key !== '{{appName}}' &&
          key !== '{{shortName}}' &&
          key !== '{{inboxName}}' &&
          key !== '{{brandName}}' &&
          key !== '{{cloudName}}',
      );

    const stale = Object.entries(resources).flatMap(([namespace, entries]) => {
      const frPath = path.resolve(__dirname, '../../../locales/fr-FR', namespace + '.json');
      let fr: Record<string, string>;
      try {
        fr = JSON.parse(readFileSync(frPath, 'utf8'));
      } catch {
        return [];
      }
      return Object.entries(fr)
        .filter(([key, value]) => {
          const enValue = (entries as Record<string, unknown>)[key];
          if (typeof value !== 'string' || typeof enValue !== 'string') return false;
          const allowed = new Set(extractVars(enValue));
          return extractVars(value).some((v) => !allowed.has(v));
        })
        .map(([key]) => `${namespace}.${key}`);
    });

    expect(stale).toEqual([]);
  });
});
