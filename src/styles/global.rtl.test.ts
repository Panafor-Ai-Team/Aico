import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * Regression: Persian (RTL) must not double-mirror Switch thumbs or place
 * Tabs/Segmented sliding backgrounds with logical inset against physical offsets.
 */
describe('global RTL control fixes', () => {
  const source = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'global.css'),
    'utf8',
  );

  it('lets v6 mirror RTL switches and keeps nested LTR tracks moving forward', () => {
    expect(source).not.toContain("[role='switch']");
    expect(source).toMatch(/\.lobe-switch:dir\(ltr\)\s*\{\s*--switch-dir: 1;/);
  });

  it('keeps switch contrast and direction independent of the order of UI and density layers', () => {
    // In the browser, lobe-ui can outrank lobe-density even when global.css loads last.
    const root = parse(source);
    const overrides = new Map<string, string>();
    root.walkRules((rule) => {
      if (rule.parent !== root || !rule.selector.startsWith('.lobe-switch')) return;
      rule.walkDecls((decl) => {
        overrides.set(`${rule.selector}:${decl.prop}`, decl.value);
      });
    });

    expect(
      overrides.get('.lobe-switch[data-unchecked] > .lobe-switch__thumb:background-color'),
    ).toBe('var(--lobe-color-text-secondary)');
    expect(overrides.get('.lobe-switch:dir(ltr):--switch-dir')).toBe('1');
  });

  it('keeps Base UI slider controls LTR so dragging right moves the thumb right under RTL', () => {
    // Regression: @lobehub/ui Slider uses @base-ui/react Slider without a DirectionProvider,
    // so pointer math and thumb translate always run in LTR while inset-inline-start mirrors
    // the thumb under dir=rtl — making right-drags move the thumb left.
    const root = parse(source);
    let sliderDirection: string | undefined;
    root.walkRules((rule) => {
      if (rule.parent !== root || rule.selector !== '.lobe-slider__control') return;
      rule.walkDecls('direction', (decl) => {
        sliderDirection = decl.value;
      });
    });

    expect(sliderDirection).toBe('ltr');

    // Companion discrete/level label grids must also stay LTR so option[0]..option[n-1]
    // line up directly under the LTR slider track ends.
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    for (const relPath of [
      'src/components/DiscreteSlider/index.tsx',
      'src/features/ModelSwitchPanel/components/ControlsForm/LevelSlider.tsx',
    ]) {
      const file = readFileSync(path.join(repoRoot, relPath), 'utf8');
      expect(file).toMatch(/dir=\{['"]ltr['"]\}/);
    }
  });

  it('leaves the v6 tabs and segmented indicators to their native direction-aware offsets', () => {
    expect(source).not.toContain('--active-tab-left');
    expect(source).not.toContain('--active-item-left');
  });

  it('mirrors every lucide panel icon under RTL by its svg class', () => {
    // One global rule covers every PanelLeft*/PanelRight* (and Sidebar* alias)
    // use site, so new panel toggles cannot regress to LTR arrows.
    expect(source).toContain("svg[class*='lucide-panel-left']:dir(rtl)");
    expect(source).toContain("svg[class*='lucide-panel-right']:dir(rtl)");
    expect(source).toMatch(/lucide-panel-right'\]:dir\(rtl\)\s*\{\s*transform:\s*scaleX\(-1\);/);
  });

  it('mirrors horizontal lucide arrows under RTL, except physical keys in <kbd>', () => {
    // Regression: the document portal "back" ArrowLeft pointed into the content
    // in Persian. One global rule covers every ArrowLeft/Right-family use site.
    const rule = /svg:is\(([\s\S]*?)\):dir\(rtl\):not\(kbd \*\)\s*\{\s*scale:\s*-1 1;\s*\}/.exec(
      source,
    );
    expect(rule).not.toBeNull();
    for (const icon of ['arrow-left', 'arrow-right', 'circle-arrow-right', 'arrow-big-left']) {
      expect(rule![1]).toContain(`[class*='lucide-${icon}']`);
    }
    // `scale`, not `transform`, so a use site's own rotate() still composes.
    expect(rule![0]).not.toContain('transform');
    // Chevrons are excluded on purpose (RTL-aware placement / rotated disclosures).
    expect(rule![1]).not.toContain('chevron');
  });

  it('does not double-mirror PanaBot back-button arrows in RTL', () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    for (const relPath of [
      'src/features/PanaBot/index.tsx',
      'src/features/PanaBot/embedded/Workspace.tsx',
    ]) {
      const file = readFileSync(path.join(repoRoot, relPath), 'utf8');
      expect(file).toContain('icon={ArrowLeft}');
      expect(file).not.toMatch(/ArrowRight\s*:\s*ArrowLeft/);
    }
  });
});
