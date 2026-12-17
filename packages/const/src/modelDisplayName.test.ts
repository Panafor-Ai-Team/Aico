import { describe, expect, it } from 'vitest';

import { normalizeModelDisplayName } from './modelDisplayName';

describe('normalizeModelDisplayName', () => {
  it.each([
    ['Anthropic · Claude Opus 5 5', 'Anthropic · Claude Opus 5.5'],
    ['Anthropic · Claude Fable 5 2', 'Anthropic · Claude Fable 5.2'],
    ['Anthropic · Claude Fable 5 1', 'Anthropic · Claude Fable 5.1'],
    ['Claude Sonnet 4 5', 'Claude Sonnet 4.5'],
    ['Claude 3 7 Sonnet', 'Claude 3.7 Sonnet'],
    ['Google · Gemini 2 5 Pro', 'Google · Gemini 2.5 Pro'],
    ['DeepSeek · DeepSeek V3 2', 'DeepSeek · DeepSeek V3.2'],
    ['MiniMax · MiniMax M3 1 Flash', 'MiniMax · MiniMax M3.1 Flash'],
    ['Llama 3 1 8B Instruct', 'Llama 3.1 8B Instruct'],
    ['(Claude Opus 5 5)', '(Claude Opus 5.5)'],
  ])('restores decimal dot in %s -> %s', (input, expected) => {
    expect(normalizeModelDisplayName(input)).toBe(expected);
  });

  it.each([
    'Anthropic · Claude Opus 5',
    'Anthropic · Claude Fable 5',
    'OpenAI · GPT 6.1 Sol',
    'OpenAI · GPT 5.6 Luna',
    'MiniMax · MiniMax M3.1 Flash',
    'Qwen3 235B A22B Instruct 2507',
    'Qwen3 4B FP8',
    'Llama 3 8B Instruct',
    'Llama 3.3 70B Instruct',
    'Gemma 2 2B Instruct',
    'InternVL3 1B',
    'Kimi K2 0905',
    'DeepSeek R1 0528',
    'GPT-4 0613',
    'ERNIE 4.5 8K Preview',
    'WizardLM-2 8x22B',
    'GPT 4 o',
    'claude-opus-5-5',
  ])('leaves %s unchanged', (input) => {
    expect(normalizeModelDisplayName(input)).toBe(input);
  });
});
