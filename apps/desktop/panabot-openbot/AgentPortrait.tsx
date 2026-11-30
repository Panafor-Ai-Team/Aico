import type { AvatarMood } from '@openbot/brand/bloub-avatar-motion';
import type { AvatarMotion } from '@openbot/ui/bloub-avatar';
import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js';

import { avatarLook, mountPortrait } from './avatars/render.js';

export const [portraitTheme, setPortraitTheme] = createSignal<'light' | 'dark'>('light');

export function AgentPortrait(props: {
  class: string;
  mood: AvatarMood;
  motion: AvatarMotion;
  seed: string;
  style?: Record<string, string>;
}) {
  const look = createMemo(() => avatarLook(props.seed));
  const [hovered, setHovered] = createSignal(false);
  const draw = (element: HTMLSpanElement) => {
    const portrait = mountPortrait(element);
    createEffect(
      () => {
        const busy = props.mood === 'working' || props.mood === 'connecting';
        return {
          look: look(),
          paused: !(busy || hovered() || props.motion === 'always'),
          state: busy
            ? ('working' as const)
            : props.mood === 'asleep'
              ? ('sleeping' as const)
              : ('default' as const),
          theme: portraitTheme(),
        };
      },
      ({ look, state, paused, theme }) => portrait.draw(look, state, paused, theme),
    );
    onCleanup(portrait.dispose);
  };

  return (
    <span
      aria-hidden="true"
      class={props.class}
      style={props.style}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <span class="panabot-portrait" ref={draw} />
    </span>
  );
}
