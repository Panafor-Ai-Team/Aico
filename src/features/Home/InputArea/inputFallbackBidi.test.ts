import { describe, expect, it } from 'vitest';

import { resolveInputFallbackBidi } from './inputFallbackBidi';

describe('resolveInputFallbackBidi', () => {
  it('omits dir and plaintext for empty or neutral-only text so the caret follows page RTL/LTR', () => {
    expect(resolveInputFallbackBidi('')).toEqual({
      dir: undefined,
      multilinePlaintext: false,
    });
    expect(resolveInputFallbackBidi('12345 ...')).toEqual({
      dir: undefined,
      multilinePlaintext: false,
    });
  });

  it('sets explicit dir from the first strong character without plaintext on single lines', () => {
    expect(resolveInputFallbackBidi('سلام دنیا')).toEqual({
      dir: 'rtl',
      multilinePlaintext: false,
    });
    expect(resolveInputFallbackBidi('hello world')).toEqual({
      dir: 'ltr',
      multilinePlaintext: false,
    });
  });

  it('enables multiline plaintext only when non-whitespace text follows a newline', () => {
    expect(resolveInputFallbackBidi('سلام\n')).toEqual({
      dir: 'rtl',
      multilinePlaintext: false,
    });
    expect(resolveInputFallbackBidi('سلام\n   ')).toEqual({
      dir: 'rtl',
      multilinePlaintext: false,
    });
    expect(resolveInputFallbackBidi('سلام\nhello')).toEqual({
      dir: 'rtl',
      multilinePlaintext: true,
    });
  });
});
