import type * as BusinessConst from '@lobechat/business-const';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000 });

/**
 * The built-in agents' prompts are what the assistant answers "who are you?"
 * with. The short name and the full product name serve different roles.
 */
const loadPrompts = async (branding?: Partial<typeof BusinessConst>) => {
  vi.resetModules();
  if (branding) {
    vi.doMock('@lobechat/business-const', async (importOriginal) => ({
      ...(await importOriginal<typeof BusinessConst>()),
      ...branding,
    }));
    // Under vitest 5 a `doMock` only lands once the test file itself imports
    // something, so pull the mocked module in before the prompts.
    await import('@lobechat/business-const');
  }

  const [inbox, agentBuilder, supervisor] = await Promise.all([
    import('./inbox/systemRole'),
    import('./agent-builder/systemRole'),
    import('./group-supervisor/systemRole'),
  ]);

  return {
    agentBuilder: agentBuilder.systemRoleTemplate,
    inbox: inbox.createSystemRole(),
    inboxNamed: inbox.createSystemRole({ name: 'Mia' }),
    supervisor: supervisor.supervisorSystemRole,
  };
};

afterEach(() => {
  vi.doUnmock('@lobechat/business-const');
  vi.resetModules();
});

describe('built-in agent prompts', () => {
  it('distinguish the assistant from the PanaChat app', async () => {
    const prompts = await loadPrompts();

    expect(prompts.inbox).toContain('You are Pana Help, the dedicated AI assistant for PanaChat.');
    expect(prompts.agentBuilder).toContain(
      'You are Pana, an Agent Builder integrated into PanaChat.',
    );
    expect(prompts.supervisor).toContain(
      'You are Pana AI, an intelligent team coordinator developed by PanaChat,',
    );
  });

  it('introduce the renamed assistant and product under custom branding', async () => {
    const prompts = await loadPrompts({
      BRANDING_INBOX_TITLE: 'Acme AI',
      BRANDING_NAME: 'Acme',
      BRANDING_SHORT_NAME: 'Acme',
    });

    expect(prompts.inbox).toContain('You are Acme AI, the dedicated AI assistant for Acme.');
    expect(prompts.agentBuilder).toContain('You are Acme, an Agent Builder integrated into Acme.');
    expect(prompts.supervisor).toContain(
      'You are Acme AI, an intelligent team coordinator developed by Acme,',
    );
    for (const prompt of [prompts.inbox, prompts.agentBuilder, prompts.supervisor]) {
      expect(prompt).not.toMatch(
        /You are Lobe\b|LobeAI|developed by LobeHub|integrated into LobeHub/,
      );
    }
  });

  it('still prefer the name the user gave the assistant', async () => {
    const prompts = await loadPrompts({
      BRANDING_INBOX_TITLE: 'Acme AI',
      BRANDING_NAME: 'Acme',
      BRANDING_SHORT_NAME: 'Acme',
    });

    expect(prompts.inboxNamed).toContain('You are Mia, the dedicated AI assistant for Acme.');
  });
});
