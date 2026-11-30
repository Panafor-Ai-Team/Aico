import type { BotAvatarState } from 'bot-avatars';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { Bot } from './Bot';
import { avatarLook } from './look';

export { avatarLook };

export function mountPortrait(element: HTMLElement) {
  const root = createRoot(element);
  return {
    draw(
      look: ReturnType<typeof avatarLook>,
      state: BotAvatarState,
      paused: boolean,
      theme: 'dark' | 'light',
    ) {
      root.render(
        createElement(Bot, {
          ...look,
          interactive: !paused,
          paused,
          size: '100%',
          state,
          theme,
        }),
      );
    },
    dispose: () => root.unmount(),
  };
}
