// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('AICO_LLM_START_TIMEOUT_SECONDS', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const read = async (raw: string | undefined) => {
    vi.stubEnv('AICO_LLM_START_TIMEOUT_SECONDS', raw);
    const { getAicoConfig } = await import('../aico');
    return getAicoConfig().AICO_LLM_START_TIMEOUT_SECONDS;
  };

  it('defaults to 60 seconds when unset or empty', async () => {
    expect(await read(undefined)).toBe(60);
    expect(await read('')).toBe(60);
  });

  it('accepts a raised value within the range', async () => {
    expect(await read('120')).toBe(120);
  });

  it('clamps out-of-range values instead of failing startup', async () => {
    expect(await read('600')).toBe(240);
    expect(await read('5')).toBe(30);
  });

  it('falls back to the default for an unparsable value', async () => {
    expect(await read('two minutes')).toBe(60);
  });
});

describe('AICO_ORG_FINANCIAL_MUTATIONS', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, '', '0', 'true', '1'])(
    'requires explicit 1 even when workspace is enabled (%s)',
    async (value) => {
      vi.stubEnv('AICO_ORG_WORKSPACE', '1');
      vi.stubEnv('AICO_ORG_FINANCIAL_MUTATIONS', value);
      const { getAicoConfig } = await import('../aico');
      expect(getAicoConfig().AICO_ORG_FINANCIAL_MUTATIONS).toBe(value === '1');
    },
  );
});

describe('organization platform model clients', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('keeps independent, optional deployment approvals for each feature', async () => {
    const { getAicoConfig } = await import('../aico');
    vi.stubEnv('AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN', 'a'.repeat(64));
    vi.stubEnv('AICO_ORG_AI_MANAGER_DEPLOYMENT_PIN', 'b'.repeat(64));
    expect(getAicoConfig()).toMatchObject({
      AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN: 'a'.repeat(64),
      AICO_ORG_AI_MANAGER_DEPLOYMENT_PIN: 'b'.repeat(64),
    });
  });

  it.each([undefined, '', '0', 'true', '1'])(
    'requires separate explicit opt-ins (%s)',
    async (raw) => {
      vi.stubEnv('AICO_ORG_AI_MANAGER_MODEL_ENABLED', raw);
      vi.stubEnv('AICO_ORG_CLASSIFIER_MODEL_ENABLED', undefined);
      vi.stubEnv('AICO_ORG_AI_MANAGER_ENABLED', '1');
      vi.stubEnv('AICO_ORG_CLASSIFIER_ENABLED', '1');
      const { getAicoConfig } = await import('../aico');
      expect(getAicoConfig().AICO_ORG_AI_MANAGER_MODEL_ENABLED).toBe(raw === '1');
      expect(getAicoConfig().AICO_ORG_CLASSIFIER_MODEL_ENABLED).toBe(false);
    },
  );
});

describe('organization manager chat', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, '', '0', 'true', '1'])(
    'defaults to enabled and respects explicit overrides (%s)',
    async (value) => {
      vi.stubEnv('AICO_ORG_AI_MANAGER_CHAT_ENABLED', value);
      const { getAicoConfig } = await import('../aico');
      expect(getAicoConfig().AICO_ORG_AI_MANAGER_CHAT_ENABLED).toBe(
        value === undefined || value === '1',
      );
    },
  );
});
