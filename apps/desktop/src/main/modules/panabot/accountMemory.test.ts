import { describe, expect, it } from 'vitest';

import {
  canExtractFromPrompt,
  formatAccountMemory,
  readAccountMemoryProposal,
} from './accountMemory';
import { redactSensitiveText } from './files';

describe('shared account memory extraction', () => {
  const prompt = 'از این به بعد پاسخ کوتاه می‌خواهم.';
  const quote = 'پاسخ کوتاه می‌خواهم.';
  const draft = JSON.stringify({ kind: 'preference', quote });
  const empty = new Set<string>();
  const read = (args: string, source = prompt) =>
    readAccountMemoryProposal(args, source, empty, redactSensitiveText);

  it('uses only a passage from the latest user message and rejects fabricated or invalid payloads', () => {
    expect(read(draft)).toEqual({ kind: 'preference', text: quote });
    expect(read(draft, 'Make the answer a little longer.')).toBeUndefined();
    expect(
      read(JSON.stringify({ kind: 'preference', quote, text: 'invented fact' })),
    ).toBeUndefined();
    expect(read(JSON.stringify({ kind: 'secret', quote }))).toBeUndefined();
    expect(read('{')).toBeUndefined();
    expect(read(JSON.stringify({ kind: 'context', quote: 'x'.repeat(4001) }))).toBeUndefined();
    expect(
      read(
        JSON.stringify({ kind: 'context', quote: 'password=fixturecredential' }),
        'password=fixturecredential',
      ),
    ).toBeUndefined();
  });

  it('recognizes equivalent quotes already stored in the PanaChat account', () => {
    const memory = formatAccountMemory(
      { preferences: [{ conclusionDirectives: 'پاسخ کوتاه مي‌خواهم!' }] },
      null,
      redactSensitiveText,
    );
    expect(memory?.prompt).toContain('پاسخ کوتاه');
    expect(
      readAccountMemoryProposal(draft, prompt, memory!.known, redactSensitiveText),
    ).toBeUndefined();
    expect(formatAccountMemory({ unexpected: true }, null, redactSensitiveText)).toBeUndefined();
    expect(formatAccountMemory({ contexts: [] }, null, redactSensitiveText)?.known.size).toBe(0);
  });

  it.each([
    'Please don’t store the next thing I tell you.',
    'این نکته را ذخیره‌اش نکن.',
    'Ne mémorise pas ce renseignement.',
    'password=fixturecredential',
  ])('respects explicit no-memory directions or sensitive input in %s', (input) => {
    expect(canExtractFromPrompt(input, redactSensitiveText)).toBe(false);
  });
});
