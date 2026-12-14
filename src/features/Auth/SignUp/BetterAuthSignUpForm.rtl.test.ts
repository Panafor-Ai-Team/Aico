import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Regression: Persian signup must keep name fields RTL-aligned and show the
 * email placeholder on the right (not pinned left by type=email / UA LTR).
 */
describe('BetterAuthSignUpForm RTL field alignment', () => {
  const source = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'BetterAuthSignUpForm.tsx'),
    'utf8',
  );

  it('does not put type=email on the email Input (keeps inputMode + email validation)', () => {
    expect(source).toContain('inputMode="email"');
    expect(source).toContain('EMAIL_REGEX.test');
    expect(source).not.toMatch(/<Input[\s\S]*?type=["']email["']/);
  });

  it('applies the RTL placeholder rule to the input slot', () => {
    const styles = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../identifierStyles.ts'),
      'utf8',
    );
    expect(source).toContain('classNames={emailInputClassNames}');
    expect(styles).toContain("':placeholder-shown': 'inherit'");
    expect(styles).toContain("textAlign: 'start'");
  });

  it('keeps name inputs RTL under dir=rtl and prevents grid overflow clipping', () => {
    expect(source).toContain('nameInput');
    expect(source).toContain('min-width: 0');
    expect(source).toMatch(/label\s*\{[\s\S]*?text-align:\s*start/);
    expect(source).toMatch(/label\s*\{[\s\S]*?width:\s*100%/);
  });

  it('uses one primary label color and does not show Optional on field titles', () => {
    expect(source).toContain('color: ${cssVar.colorText}');
    expect(source).not.toContain('colorTextSecondary');
    expect(source).not.toContain('betterAuth.signup.optional');
  });
});
