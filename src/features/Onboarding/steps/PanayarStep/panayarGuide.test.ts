import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDeterministicPanayarResult,
  classifyPanayarError,
  extractJsonObject,
  requestPanayarGuidance,
} from './panayarGuide';

const fetchPresetTaskResult = vi.hoisted(() => vi.fn());

vi.mock('@/services/chat', () => ({
  chatService: {
    fetchPresetTaskResult,
  },
}));

describe('panayarGuide', () => {
  beforeEach(() => {
    fetchPresetTaskResult.mockReset();
  });

  it('extracts JSON from fenced markdown blocks', () => {
    const parsed = extractJsonObject('```json\n{"workExample":"ok","tailoredPrompt":"hello"}\n```');
    expect(parsed).toEqual({ tailoredPrompt: 'hello', workExample: 'ok' });
  });

  it('classifies auth, network, and timeout errors', () => {
    expect(classifyPanayarError(new Error('Forbidden'), { status: 403 })).toEqual({
      category: 'unauthorized',
      retryable: false,
    });
    expect(classifyPanayarError(new Error('Failed to fetch'))).toEqual({
      category: 'network',
      retryable: true,
    });
    expect(classifyPanayarError(new Error('Request timed out'))).toEqual({
      category: 'timeout',
      retryable: true,
    });
  });

  it('weaves userSentence directly into the deterministic prompt with zero brackets', () => {
    const res = buildDeterministicPanayarResult({
      answers: [
        { answer: 'مدیر بازاریابی', question: 'Q1' },
        { answer: 'نوشتن کپشن', question: 'Q2' },
        { answer: 'کوتاه و اجرایی', question: 'Q3' },
      ],
      locale: 'fa-IR',
      userSentence: 'فروشگاه قهوه تخصصی ما',
    });

    expect(res.tailoredPrompt).toContain('فروشگاه قهوه تخصصی ما');
    expect(res.tailoredPrompt).not.toContain('[');
  });

  it('returns the deterministic fallback immediately when no workspace models are verified', async () => {
    const res = await requestPanayarGuidance({
      answers: [
        { answer: 'Marketing Lead', question: 'Q1' },
        { answer: 'Drafting emails', question: 'Q2' },
        { answer: 'Short & actionable', question: 'Q3' },
      ],
      interests: ['marketing'],
      locale: 'en-US',
      verifiedModels: [],
    });

    expect(fetchPresetTaskResult).not.toHaveBeenCalled();
    expect(res.tailoredPrompt).toContain('Marketing Lead');
    expect(res.workExample).toContain('Drafting emails');
  });

  it('returns the model JSON response when chatService succeeds', async () => {
    fetchPresetTaskResult.mockImplementation(async ({ onFinish }) => {
      await onFinish(
        JSON.stringify({
          tailoredPrompt: 'یک کپشن کوتاه برای فروشگاه من بنویس.',
          workExample: 'سه گزینهٔ کوتاه برای کپشن محصول شما آماده می‌شود.',
        }),
      );
    });

    const res = await requestPanayarGuidance({
      answers: [
        { answer: 'صاحب فروشگاه', question: 'Q1' },
        { answer: 'کپشن محصول', question: 'Q2' },
        { answer: 'صمیمی', question: 'Q3' },
      ],
      interests: ['sales'],
      locale: 'fa-IR',
      verifiedModels: [
        {
          displayName: 'GPT-4.1 mini',
          id: 'gpt-4.1-mini',
          providerId: 'official',
          supportsReasoning: false,
          supportsVision: false,
        },
      ],
    });

    expect(res.tailoredPrompt).toBe('یک کپشن کوتاه برای فروشگاه من بنویس.');
    expect(res.workExample).toBe('سه گزینهٔ کوتاه برای کپشن محصول شما آماده می‌شود.');
  });
});
