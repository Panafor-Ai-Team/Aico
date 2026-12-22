// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { ClassifierInput } from './usageClassifierService';
import {
  classificationCategory,
  evaluateClassifications,
  prepareClassificationWindows,
  validateClassification,
} from './usageClassifierService';

type Link = Extract<ClassifierInput, { payer: 'organization' }>;
const turn = (n: number, override: Partial<Link> = {}): Link => ({
  orgId: 'org',
  userId: 'user',
  memberId: 'member',
  generation: 1,
  teamId: 'team',
  payer: 'organization',
  topicId: 'topic',
  segmentId: 'segment',
  localDay: '2026-12-21',
  assistant: null,
  media: false,
  authorizedAtMs: n,
  events: [{ eventId: 'event-' + n, route: 'manual' }],
  messages: [{ id: 'message-' + n, revision: '1', currentRevision: '1' }],
  ...override,
});
const run = (...items: ClassifierInput[]) => prepareClassificationWindows(items, 'v1');
const assistant = { id: 'assistant', version: 1, category: 'learning' } as const;

describe('offline organization classification', () => {
  it('reports separate synthetic confusion counts and missing coverage for each language', () => {
    const predicted = {
      category: 'learning',
      complexity: 'low',
      workRelevance: 'work',
      confidence: 0.9,
    };
    const report = evaluateClassifications(
      [
        { locale: 'fa-IR', expected: 'learning', prediction: predicted },
        { locale: 'fa-IR', expected: 'learning', prediction: { ...predicted, confidence: 0.1 } },
        { locale: 'fa-IR', expected: 'hr', prediction: predicted },
        { locale: 'en-US', expected: 'learning', prediction: null },
        { locale: 'fr-FR', expected: 'learning', prediction: predicted },
      ],
      0.5,
    );
    expect(report['fa-IR'].counts.hr.learning).toBe(1);
    expect(report['fa-IR'].counts.learning.unknown).toBe(1);
    expect(report['fa-IR'].metrics.learning).toEqual({ precision: 0.5, recall: 0.5 });
    expect(report['fa-IR'].abstention).toBeCloseTo(1 / 3);
    expect(report['en-US']).toMatchObject({
      missing: 1,
      abstention: null,
      metrics: { learning: { precision: null, recall: null } },
    });
    expect(report['fr-FR'].metrics.learning).toEqual({ precision: 1, recall: 1 });
  });
  it('seals a window across every payer boundary and carries no personal identifiers', () => {
    const boundary = {
      payer: 'personal',
      id: 'private',
      text: 'should never be retained',
    } as const;
    const result = run(turn(1), boundary, turn(2), { payer: 'unavailable' }, turn(3));
    expect(result.windows).toHaveLength(3);
    expect(JSON.stringify(result)).not.toMatch(/private|never|personal|user|topic/);
  });
  it.each([
    { orgId: 'o2' },
    { userId: 'u2' },
    { memberId: 'm2' },
    { generation: 2 },
    { teamId: 't2' },
    { topicId: 't2' },
    { segmentId: 's2' },
    { localDay: '2026-12-22' },
    { assistant: { ...assistant, category: null } },
    { authorizedAtMs: 1800001 },
  ])('isolates context changes %o', (override) => {
    expect(run(turn(1), turn(2, override)).windows).toHaveLength(2);
  });
  it('binds sealed windows to the version and stops at ten messages', () => {
    const input = Array.from({ length: 11 }, (_, n) => turn(n));
    const first = run(...input);
    expect(first.windows.map((w) => w.messages.length)).toEqual([10, 1]);
    expect(run(...input)).toEqual(first);
    expect(prepareClassificationWindows(input, 'v2').windows[0].key).not.toBe(first.windows[0].key);
  });
  it('keeps auto and manual contributions once per event on a multi-charge turn', () => {
    const entry = turn(1, {
      events: [
        { eventId: 'a', route: 'auto' },
        { eventId: 'b', route: 'manual' },
      ],
    });
    const { windows } = run(entry, entry);
    expect(windows[0].events).toEqual(entry.events);
    expect(windows[0].messages).toHaveLength(1);
    expect(() => run(entry, turn(2, { events: entry.events }))).toThrow(
      'CONFLICTING_CLASSIFIER_EVENT',
    );
    expect(() => run(turn(2), turn(1))).toThrow('UNORDERED_CLASSIFIER_LINKS');
    expect(() => run(turn(1), turn(2, { messages: turn(1).messages }))).toThrow(
      'DUPLICATE_CLASSIFIER_MESSAGE',
    );
  });
  it('omits deleted, missing and edited source messages without joining across the gap', () => {
    const result = run(
      turn(0),
      turn(1, { messages: [] }),
      turn(2, { messages: [{ id: 'removed', revision: '1', currentRevision: null }] }),
      turn(3, { messages: [{ id: 'edited', revision: '1', currentRevision: '2' }] }),
      turn(4),
    );
    expect(result.windows).toHaveLength(2);
    expect(result.unavailableEvents).toBe(3);
    expect(JSON.stringify(result)).not.toMatch(/removed|edited/);
  });
  it('prefers media, then captured assistant category without requesting message text', () => {
    const { windows } = run(turn(1, { assistant, media: true }), turn(2, { assistant }));
    expect(windows.map((w) => w.category)).toEqual(['media', 'learning']);
    for (const w of windows) {
      expect(w.messages).toEqual([]);
      expect(w).not.toHaveProperty('complexity');
    }
  });
  it('rejects malformed links without echoing inputs', () => {
    const entry = { ...turn(1), text: 'sensitive' };
    expect(() => run(entry)).toThrow(/^INVALID_CLASSIFIER_LINK$/);
    expect(() => run(turn(1, { teamId: '' }))).toThrow(/^INVALID_CLASSIFIER_LINK$/);
  });
  it('strictly validates predictions and abstentions without retaining text', () => {
    const prediction = {
      category: 'learning',
      confidence: 0.7,
      complexity: 'low',
      workRelevance: 'work',
    };
    expect(validateClassification(prediction, 0.7)).toEqual(prediction);
    expect(validateClassification(prediction, 0.8)).toMatchObject({
      category: 'unknown',
      complexity: 'unknown',
      workRelevance: 'unknown',
    });
    for (const invalid of [
      { confidence: -1 },
      { confidence: Infinity },
      { text: 'private' },
      { category: 'other' },
      { complexity: 2 },
      { workRelevance: true },
    ]) {
      expect(validateClassification({ ...prediction, ...invalid }, 0.7)).toBeNull();
    }
    expect(validateClassification(prediction, NaN)).toBeNull();
  });
});

// This checks the scorer on synthetic predictions, not a provider's quality.
it('measures all 13 labels by language, including missing and below-cutoff predictions', () => {
  const locales = ['fa-IR', 'en-US', 'fr-FR'] as const;
  const cases = locales.flatMap((locale) =>
    classificationCategory.options.flatMap((expected) => {
      const prediction = {
        category: expected,
        complexity: 'medium',
        workRelevance: 'work',
        confidence: 0.8,
      };
      return [
        { locale, expected, prediction },
        { locale, expected, prediction: { ...prediction, confidence: 0.79 } },
        { locale, expected, prediction: null },
      ];
    }),
  );
  const results = evaluateClassifications(cases, 0.8);
  for (const locale of locales) {
    const { counts, classified, missing, metrics, abstention } = results[locale];
    expect(classified).toBe(26);
    expect(missing).toBe(13);
    expect(abstention).toBeCloseTo(14 / 26);
    for (const code of classificationCategory.options) {
      if (code === 'unknown') {
        expect(metrics[code]).toEqual({ precision: 2 / 14, recall: 1 });
      } else {
        expect(metrics[code]).toEqual({ precision: 1, recall: 0.5 });
        expect(counts[code].unknown).toBe(1);
      }
    }
  }
});
