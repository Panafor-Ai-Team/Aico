import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const LOCALES_DIR = path.join(REPO_ROOT, 'locales');
const VISIBLE_LOCALES = ['fa-IR', 'en-US', 'fr-FR'];

const FORBIDDEN_BRAND_RE = /(?<![\u0600-\u06FF])لو+ب(?![\u0600-\u06FF])|لُب|\blo+be\w*|\blobot\b/i;

const collectStrings = (value: unknown, prefix = ''): Array<[string, string]> => {
  if (typeof value === 'string') return [[prefix, value]];
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      collectStrings(v, prefix ? `${prefix}.${k}` : k),
    );
  }
  return [];
};

describe('user-visible locales contain no Lobe brand leaks', () => {
  it('removes Lobe / Loooobe / لووووب from onboarding telemetry.title3 across all shipped locales', () => {
    const localeDirs = readdirSync(LOCALES_DIR);
    const leaks: string[] = [];

    for (const locale of localeDirs) {
      const filePath = path.join(LOCALES_DIR, locale, 'onboarding.json');
      const data = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, string>;
      const title3 = data['telemetry.title3'] ?? '';
      if (/لو+ب|lo+be|луу+б/i.test(title3)) {
        leaks.push(`${locale}/onboarding.json: ${title3}`);
      }
    }

    expect(leaks).toEqual([]);
  });

  it('contains no Lobe, Loooobe, Lobot, or lobe.id leaks across visible locales (fa-IR, en-US, fr-FR)', () => {
    const leaks: string[] = [];

    for (const locale of VISIBLE_LOCALES) {
      const dir = path.join(LOCALES_DIR, locale);
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
        const data = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
        for (const [key, text] of collectStrings(data)) {
          if (FORBIDDEN_BRAND_RE.test(text)) {
            leaks.push(`${locale}/${file} -> ${key}: ${text}`);
          }
        }
      }
    }

    expect(leaks).toEqual([]);
  });
});
