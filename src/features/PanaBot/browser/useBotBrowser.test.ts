import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useBotBrowser } from './useBotBrowser';

const browser = vi.hoisted(() => ({
  attachSelection: vi.fn(),
  close: vi.fn(),
  control: vi.fn(),
  open: vi.fn(),
  selection: vi.fn(),
  state: vi.fn(),
}));
vi.mock('./native', () => ({ getBrowserBridge: () => browser }));
const scope = { organizationId: 'org', ownerKey: 'viewer' };
const target = { botId: 'bot', scope };
const page = {
  failed: false,
  id: 'guest',
  loading: false,
  origin: 'https://site.test',
  owner: 'human',
};
const handle = { ...target, id: page.id };
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('waits for user handoff, previews the selected text and starts a mission only on submission', async () => {
  browser.state.mockResolvedValue(null);
  browser.open.mockResolvedValue(page);
  browser.control.mockResolvedValue({ ...page, owner: 'assistant' });
  const excerpt = { origin: page.origin, text: 'Selected ordinary text', token: 'reviewed' };
  browser.selection.mockResolvedValue(excerpt);
  browser.attachSelection.mockResolvedValue({ id: 'saved-file' });
  const send = vi.fn().mockResolvedValue({ sequence: 1 });
  const { result } = renderHook(() => useBotBrowser(scope, target.botId, send));
  act(() => {
    result.current.setAddress('https://site.test/work');
  });
  await act(() => result.current.open());
  expect(browser.open).toHaveBeenCalledExactlyOnceWith({
    ...target,
    url: 'https://site.test/work',
  });
  await act(() => result.current.preview());
  expect(browser.selection).not.toHaveBeenCalled();
  await act(() => result.current.toggleControl());
  await act(() => result.current.preview());
  expect(result.current.excerpt).toEqual(excerpt);
  expect(browser.attachSelection).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  act(() => {
    result.current.setPrompt('Summarize this');
  });
  await act(() => result.current.submit());
  expect(browser.attachSelection).toHaveBeenCalledExactlyOnceWith({
    ...handle,
    token: excerpt.token,
  });
  expect(send).toHaveBeenCalledExactlyOnceWith({
    attachmentIds: ['saved-file'],
    botId: 'bot',
    prompt: 'Summarize this',
    type: 'startRun',
  });
  expect(result.current.sent).toBe(true);
  expect(result.current.excerpt).toBeUndefined();
});
