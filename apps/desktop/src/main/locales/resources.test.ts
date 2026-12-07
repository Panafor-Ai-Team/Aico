import { describe, expect, it } from 'vitest';

import { loadResources } from './resources';

describe('native desktop consent', () => {
  it.each(['en-US', 'fa-IR', 'fr-FR', 'zh-CN'])(
    'explains control and the global stop shortcut in %s',
    async (locale) => {
      const messages = await loadResources(locale, 'dialog');
      expect(messages['computer.title']).toBeTruthy();
      expect(messages['computer.allow']).toBeTruthy();
      expect(messages['computer.explain']).toContain('Shift+Esc');
      expect(messages['computer.scheduleTitle']).toBeTruthy();
      expect(messages['computer.scheduleExplain']).toContain('{{routine}}');
      expect(messages['connector.title']).toBeTruthy();
      expect(messages['connector.details']).toContain('{{connector}}');
    },
  );
});
