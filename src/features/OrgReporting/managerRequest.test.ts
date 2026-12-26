import { expect, it } from 'vitest';

import { managerRequest } from './managerRequest';

it('blocks free text without model chat even when it resembles a preset', () => {
  expect(managerRequest(false, 'هزینه')).toBeNull();
  expect(managerRequest(false, 'سلام')).toBeNull();
  expect(managerRequest(true, '   ')).toBeNull();
});

it.each([true, false])('keeps explicit presets separate from the draft with chat %s', (enabled) => {
  expect(managerRequest(enabled, 'private draft', 'recommendations')).toEqual({
    kind: 'report',
    tool: 'recommendations',
  });
});

it.each(['سلام', 'هزینه', '؟'])('routes typed %s only to chat', (question) => {
  expect(managerRequest(true, ' ' + question + ' ')).toEqual({ kind: 'chat', question });
});
