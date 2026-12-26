import { describe, expect, it } from 'vitest';

import { buildPanayarRecommendations, inferPanayarDomain } from './recommendations';

describe('Panayar recommendations', () => {
  it('infers domain from Persian and English answers', () => {
    expect(inferPanayarDomain('برنامه‌نویس و بررسی کد')).toBe('coding');
    expect(inferPanayarDomain('فروشگاه آنلاین و پاسخ مشتری')).toBe('sales');
    expect(inferPanayarDomain('Student summarizing research papers')).toBe('research');
    expect(inferPanayarDomain('Marketing campaign captions')).toBe('marketing');
  });

  it('includes agent, skill, and connection when connections are enabled', () => {
    const items = buildPanayarRecommendations({
      answers: ['Software Engineer', 'Debugging & code review'],
      connectionsEnabled: true,
      interests: ['coding'],
    });

    expect(items.map((item) => item.kind)).toEqual(['agent', 'skill', 'connection']);
    expect(items[2].titleKey).toBe('panayar.recommendations.coding.connTitle');
  });

  it('hides connection recommendations when workspace connections are disabled', () => {
    const items = buildPanayarRecommendations({
      answers: ['Marketing Lead'],
      connectionsEnabled: false,
      interests: ['marketing'],
    });

    expect(items.map((item) => item.kind)).toEqual(['agent', 'skill']);
  });
});
