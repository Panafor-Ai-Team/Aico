import { renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';

import { ShareImageContext } from '@/features/ShareModal/ShareImage/ShareImageContext';

import { usePrivateChat } from '../../../packages/builtin-tool-user-interaction/src/client/Render/usePrivateChat';

const viewer = vi.hoisted(() => ({ signedIn: true, shared: false }));

vi.mock('@/features/Conversation/store', () => ({
  contextSelectors: { isSharePage: () => viewer.shared },
  useConversationStore: (select: () => boolean) => select(),
}));
vi.mock('@/store/user', () => ({
  useUserStore: (select: () => boolean) => select(),
}));
vi.mock('@/store/user/selectors', () => ({
  authSelectors: { isLogin: () => viewer.signedIn },
}));

it.each([
  [true, false, true],
  [false, false, false],
  [true, true, false],
  [false, true, false],
])('personal controls with login=%s share=%s are available=%s', (signedIn, shared, expected) => {
  Object.assign(viewer, { shared, signedIn });
  const { result } = renderHook(usePrivateChat);
  expect(result.current).toBe(expected);
});

it('hides personal controls in a signed-in owner’s share image without a share ID', () => {
  Object.assign(viewer, { shared: false, signedIn: true });
  const { result } = renderHook(usePrivateChat, {
    wrapper: ({ children }) => createElement(ShareImageContext, { value: true }, children),
  });
  expect(result.current).toBe(false);
});
