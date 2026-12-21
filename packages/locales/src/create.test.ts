import type { InitOptions } from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { addResourceBundle, emit, init, on, reloadResources, storeOn, use } = vi.hoisted(() => ({
  addResourceBundle: vi.fn(),
  emit: vi.fn(),
  init: vi.fn((_options: InitOptions) => Promise.resolve()),
  on: vi.fn(),
  reloadResources: vi.fn(() => Promise.resolve()),
  storeOn: vi.fn(),
  use: vi.fn(),
}));

vi.mock('i18next', () => {
  const instance: any = {
    addResourceBundle,
    emit,
    init,
    language: 'zh-CN',
    on,
    reloadResources,
    store: { on: storeOn },
    use: (...args: unknown[]) => {
      use(...args);
      return instance;
    },
  };
  return { default: instance };
});
vi.mock('i18next-browser-languagedetector', () => ({ default: {} }));
vi.mock('i18next-resources-to-backend', () => ({ default: () => ({}) }));
vi.mock('react-i18next', () => ({ initReactI18next: {} }));

const { createI18nNext } = await import('./create');

describe('createI18nNext', () => {
  beforeEach(() => {
    addResourceBundle.mockClear();
    init.mockClear();
    emit.mockClear();
    reloadResources.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not bind every consumer to the resource store', () => {
    createI18nNext('zh-CN').init();

    // `bindI18nStore: 'added'` re-renders every `useTranslation` consumer once per
    // lazily-loaded bundle — ~30 full-tree passes during boot.
    expect(init.mock.calls[0]![0].react).not.toHaveProperty('bindI18nStore');
  });

  it('emits one languageChanged after the fallback resources are replaced', async () => {
    await createI18nNext('zh-CN').init();
    await vi.waitFor(() => expect(reloadResources).toHaveBeenCalled());

    expect(emit).toHaveBeenCalledWith('languageChanged', 'zh-CN');
    expect(emit.mock.calls.filter(([event]) => event === 'languageChanged')).toHaveLength(1);
  });

  it('reloads the bundled namespaces once for English in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    await createI18nNext('en-US').init();
    await vi.waitFor(() => expect(reloadResources).toHaveBeenCalledOnce());
    expect(reloadResources).toHaveBeenCalledWith(
      ['en-US'],
      ['aico', 'chat', 'common', 'error', 'home'],
    );

    expect(emit.mock.calls.filter(([event]) => event === 'languageChanged')).toHaveLength(1);
  });

  it('renders the bundled Persian default without a refresh', async () => {
    await createI18nNext().init();
    expect(init.mock.calls[0]![0]).toMatchObject({
      fallbackLng: { default: ['fa-IR'] },
      lng: 'fa-IR',
      resources: {
        'fa-IR': {
          chat: { 'agentDeliveries.loadError': 'کارهای تحویل‌شده بارگیری نشدند.' },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(reloadResources).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});

it('does not seed French chat with Persian text while the translation loads', async () => {
  init.mockClear();
  await createI18nNext('fr-FR').init();
  const options = init.mock.calls[0]![0];
  expect(options.fallbackLng).toMatchObject({ 'fr-FR': ['en-US'] });
  expect(options.resources?.['fr-FR']?.chat).not.toHaveProperty('inputQueue.edit', 'ویرایش');
});

it.each([
  ['fa-IR', 'سهمیهٔ من', 'بایگانی تیم'],
  ['fr-FR', 'Mon quota', 'Archiver l’équipe'],
  ['en-US', 'My quota', 'Archive team'],
])(
  'has organization controls on first paint without a lazy language request in %s',
  async (lng, quota, archive) => {
    init.mockClear();
    await createI18nNext(lng).init();
    expect(init.mock.calls[0]![0].resources?.[lng]?.aico).toMatchObject({
      'org.myQuota': quota,
      'org.archive': archive,
    });
  },
);
