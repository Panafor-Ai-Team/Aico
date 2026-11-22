import { describe, expect, it } from 'vitest';

import { MAIN_CHAT_INPUT_LEFT_ACTIONS } from './leftActions';

describe('MAIN_CHAT_INPUT_LEFT_ACTIONS', () => {
  it('exposes the thinking level next to the model trigger', () => {
    expect(MAIN_CHAT_INPUT_LEFT_ACTIONS).toContain('reasoningEffort');
  });
});
