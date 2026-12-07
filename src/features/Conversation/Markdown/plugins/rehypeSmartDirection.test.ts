import { describe, expect, it } from 'vitest';

import { rehypeSmartDirection } from './rehypeSmartDirection';

const el = (tagName: string, children: any[], properties: Record<string, unknown> = {}) => ({
  children,
  properties,
  tagName,
  type: 'element',
});

const text = (value: string) => ({ type: 'text', value });

describe('rehypeSmartDirection', () => {
  it('assigns per-paragraph rtl and ltr in a bilingual message', () => {
    const p1 = el('p', [text('Docker بالا نمیاد')]);
    const p2 = el('p', [text('Please check the logs')]);
    const p3 = el('p', [text('12345 👍')]);
    const tree = { children: [p1, p2, p3], type: 'root' };

    rehypeSmartDirection()(tree);

    expect(p1.properties.dir).toBe('rtl');
    expect(p2.properties.dir).toBe('ltr');
    expect(p3.properties.dir).toBeUndefined();
  });

  it('ignores inline code and raw URLs when determining block direction and forces code ltr', () => {
    const code = el('code', [text('npm run dev')]);
    const link = el('a', [text('https://example.com/path')], {
      href: 'https://example.com/path',
    });
    const p = el('p', [code, text(' '), link, text(' کار نمی‌کنه')]);
    const pre = el('pre', [el('code', [text('const سلام = 1;')])]);
    const tree = { children: [p, pre], type: 'root' };

    rehypeSmartDirection()(tree);

    expect(p.properties.dir).toBe('rtl');
    expect(code.properties.dir).toBe('ltr');
    expect(pre.properties.dir).toBe('ltr');
  });

  it('sets list and individual list item directions independently', () => {
    const li1 = el('li', [text('React رو نصب کن')]);
    const li2 = el('li', [text('Run the unit tests')]);
    const ul = el('ul', [li1, li2]);
    const tree = { children: [ul], type: 'root' };

    rehypeSmartDirection()(tree);

    expect(li1.properties.dir).toBe('rtl');
    expect(li2.properties.dir).toBe('ltr');
    expect(ul.properties.dir).toBe('rtl');
  });
});
