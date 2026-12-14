import { describe, expect, it } from 'vitest';

import { createSystemRole } from './agents/inbox/systemRole';
import {
  getAgentRuntimeConfig,
  getReplyLanguageInstruction,
  isPersianLocale,
  PERSIAN_NATURAL_TONE_INSTRUCTION,
} from './index';
import { BUILTIN_AGENT_SLUGS } from './types';

describe('replyLanguage', () => {
  it('detects Persian locales across exact and subtag variants', () => {
    expect(isPersianLocale('fa')).toBe(true);
    expect(isPersianLocale('fa-IR')).toBe(true);
    expect(isPersianLocale('FA_IR')).toBe(true);
    expect(isPersianLocale('en-US')).toBe(false);
    expect(isPersianLocale('fr-FR')).toBe(false);
  });

  it('appends natural Persian tone guidance for Persian locales', () => {
    const instruction = getReplyLanguageInstruction('fa-IR');

    expect(instruction).toContain('Preferred reply language: fa-IR.');
    expect(instruction).toContain(PERSIAN_NATURAL_TONE_INSTRUCTION);
  });

  it('keeps non-Persian locales on the base reply-language instruction', () => {
    expect(getReplyLanguageInstruction('en-US')).toBe(
      'Preferred reply language: en-US. Use this language unless the user explicitly asks to switch.',
    );
    expect(getReplyLanguageInstruction('zh-CN')).toBe(
      'Preferred reply language: zh-CN. Use this language unless the user explicitly asks to switch.',
    );
  });

  it('includes natural Persian guidance in the default inbox prompt even without userLocale', () => {
    const prompt = createSystemRole();

    expect(prompt).toContain(PERSIAN_NATURAL_TONE_INSTRUCTION);
  });

  it('does not duplicate Persian tone guidance for inbox when userLocale is fa-IR', () => {
    const prompt = getAgentRuntimeConfig(BUILTIN_AGENT_SLUGS.inbox, {
      userLocale: 'fa-IR',
    })?.systemRole;

    expect(prompt).toBeDefined();
    expect(prompt!.split(PERSIAN_NATURAL_TONE_INSTRUCTION)).toHaveLength(2);
    expect(prompt).toContain('Preferred reply language: fa-IR.');
  });

  it('injects natural Persian guidance for other builtin agents when userLocale is fa-IR', () => {
    const prompt = getAgentRuntimeConfig(BUILTIN_AGENT_SLUGS.agentBuilder, {
      userLocale: 'fa-IR',
    })?.systemRole;

    expect(prompt).toContain(PERSIAN_NATURAL_TONE_INSTRUCTION);
  });
});
