import { describe, expect, it } from 'vitest';

import en from '../../../../../locales/en-US/setting.json';
import fa from '../../../../../locales/fa-IR/setting.json';
import fr from '../../../../../locales/fr-FR/setting.json';
import { getAgentRuntimeConfig, PERSIAN_NATURAL_TONE_INSTRUCTION } from '../../index';
import { createSystemRole } from './systemRole';

describe('inbox createSystemRole', () => {
  it('makes product guidance available without tools or a configured language', () => {
    const prompt = createSystemRole();
    expect(prompt).toContain('You are Pana Help, the dedicated AI assistant for PanaChat.');
    expect(prompt).toContain('پانایار in Persian and Pana Help in other languages');
    expect(prompt).not.toMatch(/Preferred reply language/i);
    expect(prompt).toContain(PERSIAN_NATURAL_TONE_INSTRUCTION);
    expect(prompt).toContain('PanaChat is an AI workspace');
    expect(prompt).toContain('Settings → Appearance → Theme');
    expect(prompt).toContain('applies immediately');
    expect(prompt).toContain('Automatic follows the device theme');
    expect(prompt).toContain('model selector');
    expect(prompt).toContain('Create Agent');
    expect(prompt).toContain('Connectors');
    expect(prompt).toContain('knowledge base');
    expect(prompt).toContain('redacted error');
  });

  it.each([en, fa, fr])(
    'uses the actual appearance and theme labels ($tab.appearance)',
    (labels) => {
      const prompt = createSystemRole();
      for (const key of [
        'tab.appearance',
        'settingCommon.themeMode.title',
        'settingCommon.themeMode.auto',
        'settingCommon.themeMode.light',
        'settingCommon.themeMode.dark',
      ] as const)
        expect(prompt).toContain(labels[key]);
    },
  );

  it.each([
    ['fa-IR', 'پانایار'],
    ['en-US', 'Pana Help'],
    ['fr-FR', 'Pana Help'],
  ])('uses the preferred language in %s even with a fallback title', (userLocale, name) => {
    const prompt = getAgentRuntimeConfig('inbox', {
      agentTitle: 'Pana Help',
      userLocale,
    })!.systemRole;
    expect(prompt).toContain(`You are ${name},`);
    expect(prompt.match(/Preferred reply language:/g)).toHaveLength(1);
    expect(prompt).toContain(`Preferred reply language: ${userLocale}.`);
  });

  it('preserves a personal name, role or both and ignores blank values', () => {
    expect(createSystemRole({ name: '芙莉莲' })).toContain('You are 芙莉莲,');
    expect(createSystemRole({ name: '芙莉莲', title: '魔法使' })).toContain(
      'You are 芙莉莲 (魔法使),',
    );
    expect(createSystemRole({ title: 'Health Assistant' })).toContain('You are Health Assistant,');
    expect(createSystemRole({ name: '  ', title: '' })).toContain('You are Pana Help,');
    expect(createSystemRole({ name: 'Pana AI', title: 'Finance' })).toContain(
      'You are Pana AI (Finance),',
    );
    expect(createSystemRole({ name: 'Ada', title: 'Pana AI' })).not.toContain('پانایار');
  });

  it('keeps custom system instructions authoritative and limits help to the inbox', () => {
    const storedSystemRole = 'Translate text.';
    expect(getAgentRuntimeConfig('inbox', { storedSystemRole })?.systemRole).toBe(storedSystemRole);
    expect(getAgentRuntimeConfig('page-agent', {})?.systemRole).not.toContain('<product_guide>');
  });
});
