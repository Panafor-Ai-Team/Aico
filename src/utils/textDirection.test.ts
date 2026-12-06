import { createElement, Fragment } from 'react';
import { describe, expect, it } from 'vitest';

import {
  extractTextFromReactNode,
  getSmartTextDirection,
  getTextDirectionFromFirstStrong,
  resolveAppDirection,
} from './textDirection';

describe('getTextDirectionFromFirstStrong', () => {
  it('returns rtl when the first strong character is Persian/Arabic', () => {
    expect(getTextDirectionFromFirstStrong('سلام world')).toBe('rtl');
    expect(getTextDirectionFromFirstStrong('  سلام')).toBe('rtl');
  });

  it('returns ltr when the first strong character is Latin', () => {
    expect(getTextDirectionFromFirstStrong('hello سلام')).toBe('ltr');
    expect(getTextDirectionFromFirstStrong('  hello')).toBe('ltr');
  });

  it('keeps rtl when English appears mid Persian sentence', () => {
    expect(getTextDirectionFromFirstStrong('من از GPT استفاده می‌کنم')).toBe('rtl');
  });

  it('ignores leading digits and punctuation', () => {
    expect(getTextDirectionFromFirstStrong('123 سلام')).toBe('rtl');
    expect(getTextDirectionFromFirstStrong('...hello')).toBe('ltr');
  });

  it('returns null for empty or neutral-only text', () => {
    expect(getTextDirectionFromFirstStrong('')).toBeNull();
    expect(getTextDirectionFromFirstStrong('   ')).toBeNull();
    expect(getTextDirectionFromFirstStrong('123')).toBeNull();
  });
});

describe('extractTextFromReactNode', () => {
  it('passes plain strings through', () => {
    expect(extractTextFromReactNode('سلام world')).toBe('سلام world');
  });

  it('joins arrays such as stream-animation spans', () => {
    expect(extractTextFromReactNode(['Hello', ' ', 'سلام'])).toBe('Hello سلام');
  });

  it('reads through elements, fragments and nesting', () => {
    const node = createElement(
      Fragment,
      null,
      createElement('span', null, 'Hello'),
      ' ',
      createElement('span', null, createElement('b', null, 'سلام')),
    );
    expect(extractTextFromReactNode(node)).toBe('Hello سلام');
  });

  it('ignores nullish, boolean and unknown children', () => {
    expect(extractTextFromReactNode(null)).toBe('');
    expect(extractTextFromReactNode(undefined)).toBe('');
    expect(extractTextFromReactNode(false)).toBe('');
    expect(extractTextFromReactNode([null, 'hi', false])).toBe('hi');
  });

  it('keeps first-strong order across node boundaries', () => {
    // Persian word wrapped in its own span must not steal the direction when
    // the message starts with English.
    const node = [createElement('span', null, 'Hello'), createElement('span', null, 'سلام')];
    expect(getTextDirectionFromFirstStrong(extractTextFromReactNode(node))).toBe('ltr');
  });
});

describe('getSmartTextDirection', () => {
  it('returns rtl for pure Persian and ltr for pure English', () => {
    expect(getSmartTextDirection('سلام دنیا')).toBe('rtl');
    expect(getSmartTextDirection('Hello world')).toBe('ltr');
  });

  it('detects rtl for Persian sentences that start with English technical terms', () => {
    expect(getSmartTextDirection('Docker بالا نمیاد')).toBe('rtl');
    expect(getSmartTextDirection('React چیه؟')).toBe('rtl');
    expect(getSmartTextDirection('PR #947 رو مرج کن')).toBe('rtl');
    expect(getSmartTextDirection('API endpoint برای login بساز')).toBe('rtl');
  });

  it('keeps rtl when a Persian sentence contains long English terms', () => {
    expect(getSmartTextDirection('توضیح بده TypeScript discriminated union with generics')).toBe(
      'rtl',
    );
  });

  it('keeps ltr for English sentences that quote a short Persian word', () => {
    expect(getSmartTextDirection('Please translate سلام to English')).toBe('ltr');
    expect(getSmartTextDirection('What does سلام mean?')).toBe('ltr');
  });

  it('ignores inline code, fenced code blocks, and URLs', () => {
    expect(getSmartTextDirection('`npm run dev` کار نمی‌کنه')).toBe('rtl');
    expect(getSmartTextDirection('https://example.com/some/path این لینک چیه؟')).toBe('rtl');
    expect(getSmartTextDirection('```ts\nconst x = 1;\n```\nاین کد چیکار می‌کنه؟')).toBe('rtl');
    expect(getSmartTextDirection('https://example.com/only-url')).toBeNull();
    expect(getSmartTextDirection('`only_code`')).toBeNull();
  });

  it('returns null for neutral-only text so callers can fall back to app direction', () => {
    expect(getSmartTextDirection('')).toBeNull();
    expect(getSmartTextDirection('   ')).toBeNull();
    expect(getSmartTextDirection('12345')).toBeNull();
    expect(getSmartTextDirection('👍🔥')).toBeNull();
  });
});

describe('resolveAppDirection', () => {
  it('resolves direction from explicit i18n language', () => {
    expect(resolveAppDirection('fa-IR')).toBe('rtl');
    expect(resolveAppDirection('en-US')).toBe('ltr');
    expect(resolveAppDirection('fr-FR')).toBe('ltr');
  });
});
