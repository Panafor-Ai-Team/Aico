import { describe, expect, it, vi } from 'vitest';

const moduleEvaluation = vi.hoisted(() => ({
  defaultNamespace: vi.fn(),
  localizedNamespace: vi.fn(),
}));

vi.mock('/packages/locales/src/default/common.ts', () => {
  moduleEvaluation.defaultNamespace();

  return { default: { source: 'default' } };
});

vi.mock('/locales/zh-CN/common.json', () => {
  moduleEvaluation.localizedNamespace();

  return { default: { source: 'localized' } };
});

vi.mock('/packages/locales/src/default/spend.test.ts', () => ({
  default: { source: 'test module' },
}));

describe('loadI18nNamespaceModule.desktop', () => {
  it('recovers the nested desktop namespace when the requested resource cannot be resolved', async () => {
    const desktop = await import('./loadI18nNamespaceModule.desktop');
    const onFallback = vi.fn();
    const result = await desktop.loadI18nNamespaceModuleWithFallback({
      defaultLang: 'fa-IR',
      lng: 'fr-FR',
      normalizeLocale: () => {
        throw new Error('unavailable locale');
      },
      ns: 'panabot',
      onFallback,
    });
    expect(result.default.title).toBe('PanaBot');
    expect(onFallback).toHaveBeenCalledOnce();
  });

  it('loads matching PanaBot strings for every visible locale only through the desktop loader', async () => {
    const desktop = await import('./loadI18nNamespaceModule.desktop');
    const web = await import('./loadI18nNamespaceModule.vite');
    const expected = await import('@/locales/default/desktop/panabot');
    for (const [lng, title] of [
      ['fa-IR', 'پانابات'],
      ['en-US', 'PanaBot'],
      ['fr-FR', 'PanaBot'],
    ]) {
      const params = { defaultLang: 'fa-IR', lng, normalizeLocale: () => lng, ns: 'panabot' };
      const result = await desktop.loadI18nNamespaceModule(params);
      expect(result.default.title).toBe(title);
      expect(Object.keys(result.default).sort()).toEqual(Object.keys(expected.default).sort());
      await expect(web.loadI18nNamespaceModule(params)).rejects.toThrow();
    }
  });

  it('rejects test files as translation namespaces', async () => {
    const { loadI18nNamespaceModule } = await import('./loadI18nNamespaceModule.desktop');

    await expect(
      loadI18nNamespaceModule({
        defaultLang: 'en-US',
        lng: 'en-US',
        normalizeLocale: (locale) => locale ?? 'en-US',
        ns: 'spend.test',
      }),
    ).rejects.toThrow('Missing default namespace: spend.test');
  });

  it('evaluates only the requested locale namespace', async () => {
    const { loadI18nNamespaceModule } = await import('./loadI18nNamespaceModule.desktop');

    expect(moduleEvaluation.defaultNamespace).not.toHaveBeenCalled();
    expect(moduleEvaluation.localizedNamespace).not.toHaveBeenCalled();

    const result = await loadI18nNamespaceModule({
      defaultLang: 'en-US',
      lng: 'zh-CN',
      normalizeLocale: (locale) => locale ?? 'en-US',
      ns: 'common',
    });

    expect(result.default).toEqual({ source: 'localized' });
    expect(moduleEvaluation.localizedNamespace).toHaveBeenCalledOnce();
    expect(moduleEvaluation.defaultNamespace).not.toHaveBeenCalled();
  });
});
