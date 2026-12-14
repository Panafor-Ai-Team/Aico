import { afterEach, describe, expect, it, vi } from 'vitest';

import { getSkillInstallPrompt, getSkillInstructionsUrl } from './getSkillInstructionsUrl';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getSkillInstructionsUrl', () => {
  it('should use the app marketplace when no Market is configured', () => {
    vi.stubGlobal('__SERVER_CONFIG__', undefined);
    vi.stubEnv('NEXT_PUBLIC_MARKET_BASE_URL', '');

    expect(getSkillInstallPrompt('meeting-notes')).toContain(
      'importFromMarket with identifier "meeting-notes"',
    );
    expect(getSkillInstallPrompt('meeting-notes')).not.toContain('Curl');
    expect(getSkillInstructionsUrl('meeting-notes')).toBe(
      `${window.location.origin}/marketplace/skill/meeting-notes`,
    );
  });

  it('should use the app marketplace when only the Market API URL is configured', () => {
    vi.stubGlobal('__SERVER_CONFIG__', { clientEnv: { marketBaseUrl: 'https://api.example.com' } });
    vi.stubEnv('NEXT_PUBLIC_MARKET_BASE_URL', 'https://build.example.com');

    expect(getSkillInstructionsUrl('meeting-notes')).toBe(
      `${window.location.origin}/marketplace/skill/meeting-notes`,
    );
  });

  it('ignores an upstream installation host and encodes slash-containing ids', () => {
    vi.stubGlobal('__SERVER_CONFIG__', {
      clientEnv: { marketSkillInstallBaseUrl: 'https://market.lobehub.com' },
    });
    expect(getSkillInstructionsUrl('team/notes')).toBe(
      `${window.location.origin}/marketplace/skill/team%2Fnotes`,
    );
  });

  it.each(['https://market.example.com', 'https://market.example.com/'])(
    'should use the dedicated installation URL configuration: %s',
    (marketSkillInstallBaseUrl) => {
      vi.stubGlobal('__SERVER_CONFIG__', {
        clientEnv: { marketBaseUrl: 'https://api.example.com', marketSkillInstallBaseUrl },
      });
      vi.stubEnv('NEXT_PUBLIC_MARKET_BASE_URL', 'https://build.example.com');

      expect(getSkillInstructionsUrl('meeting-notes')).toBe(
        'https://market.example.com/s/skills/meeting-notes',
      );
    },
  );

  it('should preserve a configured base path and encode the identifier', () => {
    vi.stubGlobal('__SERVER_CONFIG__', {
      clientEnv: { marketSkillInstallBaseUrl: 'https://market.example.com/base/' },
    });

    expect(getSkillInstructionsUrl('team/meeting notes')).toBe(
      'https://market.example.com/base/s/skills/team%2Fmeeting%20notes',
    );
  });
});
