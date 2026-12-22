// @vitest-environment node
import { expect, it } from 'vitest';

import { calibrateClassifier } from './usageClassifierCalibration';
import { classificationCategory } from './usageClassifierService';

function prompts(input?: unknown) {
  const result = calibrateClassifier(input);
  if (!('samples' in result)) throw new Error('Missing prompts');
  return result.samples;
}

// Synthetic responses exercise the machinery, not any provider's quality.
const predictions = (samples: ReturnType<typeof prompts>, split: 'validation' | 'heldout') =>
  samples.map(({ id }, index) => ({
    id,
    prediction: {
      category: classificationCategory.options[Math.floor(index / 3)],
      confidence: 0.91,
      complexity: (split === 'validation'
        ? [
            'medium',
            'low',
            'high',
            'low',
            'high',
            'medium',
            'high',
            'medium',
            'medium',
            'medium',
            'medium',
            'low',
            'unknown',
          ]
        : [
            'medium',
            'high',
            'low',
            'medium',
            'medium',
            'high',
            'high',
            'medium',
            'medium',
            'medium',
            'medium',
            'low',
            'unknown',
          ])[Math.floor(index / 3)],
      workRelevance: 'work',
    },
  }));

const approval = {
  approvalId: 'fixture',
  minimumPrecision: 0.8,
  minimumRecall: 0.8,
  maximumAbstention: 0.1,
};
const validationPrompts = prompts();
const input = {
  model: 'model',
  origin: 'https://eu.example.test',
  region: 'region',
  provider: 'provider',
  version: 1,
  threshold: 0.8,
  validation: predictions(validationPrompts, 'validation'),
};
const heldoutPrompts = prompts({ ...input, approval });
const heldout = predictions(heldoutPrompts, 'heldout');

it('keeps validation and held-out text disjoint in all three locales and covers every category', () => {
  const all = [...validationPrompts, ...heldoutPrompts];
  expect(new Set(all.map((s) => s.id))).toHaveLength(78);
  expect(new Set(all.map((s) => s.text))).toHaveLength(78);
  for (const batch of [validationPrompts, heldoutPrompts]) {
    for (const locale of ['en-US', 'fa-IR', 'fr-FR'])
      expect(batch.filter((s) => s.locale === locale)).toHaveLength(13);
    for (const sample of batch)
      expect(Object.keys(sample).sort()).toEqual(['id', 'locale', 'text']);
  }
});

it('rejects duplicate or mixed sample IDs, unapproved held-out scores, and inadequate calibration', () => {
  expect(() => calibrateClassifier({ ...input, heldout })).toThrow('CALIBRATION_APPROVAL_REQUIRED');
  for (const validation of [
    heldout,
    input.validation.slice(1),
    [input.validation[0], ...input.validation],
  ]) {
    expect(() => calibrateClassifier({ ...input, validation })).toThrow(
      'INVALID_CALIBRATION_SAMPLE_SET',
    );
  }
  expect(() => calibrateClassifier({ ...input, approval, threshold: 0.98 })).toThrow(
    'VALIDATION_QUALITY_BELOW_FLOOR',
  );
});

it('requires each language to pass and never echoes text or produces a passing ID on abstention or invalid output', () => {
  const valid = calibrateClassifier({ ...input, approval, heldout });
  if (!('calibrationId' in valid)) throw new Error('Missing score');
  expect(valid.passed).toBe(true);
  expect(valid.calibrationPin).toMatch(/^[a-f0-9]{64}$/);
  expect(valid.calibrationId).toMatch(/^[a-f0-9]{64}$/);
  expect(valid.heldout['fr-FR'].counts.hr.hr).toBe(1);
  expect(valid.heldout['en-US'].metrics.finance_legal.precision).toBe(1);
  const invalid = heldout.map((row, i) => {
    if (i === 1) return { ...row, prediction: { ...row.prediction, confidence: 0.2 } };
    if (i === 2) return { ...row, prediction: { ...row.prediction, extra: 'sensitive' } };
    return row;
  });
  const rejected = calibrateClassifier({ ...input, approval, heldout: invalid });
  expect(rejected).toMatchObject({
    passed: false,
    calibrationId: null,
    heldout: { 'fr-FR': { missing: 1 }, 'fa-IR': { counts: { correspondence: { unknown: 1 } } } },
  });
  expect(JSON.stringify(rejected)).not.toContain('sensitive');
  expect(JSON.stringify(rejected)).not.toContain(heldoutPrompts[0].text);
});

it('rejects always-low complexity in either split even with perfect categories', () => {
  const low = (row: (typeof heldout)[number]) => ({
    ...row,
    prediction: { ...row.prediction, complexity: 'low' },
  });
  expect(() =>
    calibrateClassifier({ ...input, approval, validation: input.validation.map(low) }),
  ).toThrow('VALIDATION_QUALITY_BELOW_FLOOR');
  const heldoutOneLocale = heldout.map((row, i) =>
    heldoutPrompts[i].locale === 'fa-IR' ? low(row) : row,
  );
  expect(calibrateClassifier({ ...input, approval, heldout: heldoutOneLocale })).toMatchObject({
    passed: false,
    calibrationId: null,
    calibrationPin: null,
    heldout: {
      'fa-IR': {
        metrics: { learning: { precision: 1, recall: 1 } },
        complexity: { metrics: { high: { recall: 0 }, low: { precision: 2 / 12 } } },
      },
      'fr-FR': { complexity: { metrics: { low: { precision: 1, recall: 1 } } } },
    },
  });
});
