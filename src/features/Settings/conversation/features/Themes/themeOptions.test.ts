import { highlighterThemes, mermaidThemes } from '@lobehub/ui';
import { describe, expect, it } from 'vitest';

import { getThemeOptions } from './themeOptions';

describe('conversation theme options', () => {
  it.each([
    { name: 'code highlighting', themes: highlighterThemes },
    { name: 'Mermaid', themes: mermaidThemes },
  ])('brands the $name preset without changing saved IDs or other themes', ({ themes }) => {
    const options = getThemeOptions(themes, 'Pana Theme');

    expect(options.find(({ value }) => value === 'lobe-theme')?.label).toBe('Pana Theme');
    expect(options.map(({ value }) => value)).toEqual(themes.map(({ id }) => id));
    expect(options.filter(({ value }) => value !== 'lobe-theme')).toEqual(
      themes
        .filter(({ id }) => id !== 'lobe-theme')
        .map(({ displayName, id }) => ({
          label: displayName,
          value: id,
        })),
    );
    expect(getThemeOptions(themes, 'تم پانا')).toContainEqual({
      label: 'تم پانا',
      value: 'lobe-theme',
    });
  });
});
