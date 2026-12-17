import type { OpenAIChatMessage } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { chainSummaryGenerationTitle } from '../summaryGenerationTitle';
import {
  chainSummaryTitle,
  TOPIC_TITLE_JSON_SCHEMA,
  TOPIC_TITLE_PROMPT_VERSION,
} from '../summaryTitle';

describe('chainSummaryTitle', () => {
  it('should use the default model if the token count is below the GPT-3.5 limit', async () => {
    // Arrange
    const messages: OpenAIChatMessage[] = [
      { content: 'Hello, how can I assist you?', role: 'assistant' },
      { content: 'I need help with my account.', role: 'user' },
    ];
    const currentLanguage = 'en-US';

    // Act
    const result = chainSummaryTitle(messages, currentLanguage);

    // Assert
    expect(result).toMatchSnapshot();
    expect(TOPIC_TITLE_PROMPT_VERSION).toBe('v1.1');
    expect(TOPIC_TITLE_JSON_SCHEMA.name).toBe('topic_title');
  });

  it('uses the user prompt for automatic titles even after an English assistant reply', () => {
    const result = chainSummaryTitle(
      [
        { content: 'از خودت بگو', role: 'user' },
        { content: 'I am Kian.', role: 'assistant' },
      ],
      'auto',
    );

    expect(result.messages[0].content).toContain("language of the user's latest message");
    expect(result.messages[0].content).toContain('Persian (fa-IR)');
    expect(result.messages[0].content).not.toContain('locale code: auto');
  });

  it('does not pass a literal automatic locale to media title generation', () => {
    const prompt = chainSummaryGenerationTitle(['یک گربه'], 'image', 'auto').messages?.[0].content;
    expect(prompt).toContain('fa-IR');
    expect(prompt).not.toContain('auto');
  });

  // Regression: a message sent as "[Image #1] [Image #2] dup test" was titled
  // "Image #1 dup test".
  it('leaves inline image references out of the conversation text', () => {
    const result = chainSummaryTitle(
      [{ content: '[Image #1] [Image #2] compare these logos', role: 'user' }],
      'en-US',
    );

    expect(result.messages[1].content).toContain('<user>\ncompare these logos\n</user>');
    expect(result.messages[1].content).not.toContain('Image #');
  });
});
