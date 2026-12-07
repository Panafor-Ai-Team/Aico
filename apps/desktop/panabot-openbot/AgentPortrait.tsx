import type { AvatarMood } from '@openbot/brand/bloub-avatar-motion';
import { createEffect, createMemo, createSignal, onCleanup, onSettled, Show } from 'solid-js';

import type { PanabotPortrait } from '../src/common/panabot/contracts';
import { avatarLook, mountPortrait } from './reactGuest.js';

export type { PanabotPortrait } from '../src/common/panabot/contracts';
export const [portraitTheme, setPortraitTheme] = createSignal<'light' | 'dark'>('light');

export function AgentPortrait(props: {
  class: string;
  mood: AvatarMood;
  portrait?: PanabotPortrait | null;
  seed: string;
  style?: Record<string, string>;
}) {
  const customImage = () => props.portrait?.customImage;
  const look = createMemo(() => avatarLook(props.seed, props.portrait));
  const [onScreen, setOnScreen] = createSignal(false);
  const [motionEnabled, setMotionEnabled] = createSignal(false);
  const draw = (element: HTMLSpanElement) => {
    const portrait = mountPortrait(element);
    onSettled(() => {
      const media = window.matchMedia('(prefers-reduced-motion: reduce)');
      const syncMotion = () => setMotionEnabled(!document.hidden && !media.matches);
      const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
      observer.observe(element);
      syncMotion();
      media.addEventListener('change', syncMotion);
      document.addEventListener('visibilitychange', syncMotion);
      return () => {
        observer.disconnect();
        media.removeEventListener('change', syncMotion);
        document.removeEventListener('visibilitychange', syncMotion);
      };
    });
    createEffect(
      () => {
        const busy = props.mood === 'working' || props.mood === 'connecting';
        return {
          look: look(),
          paused: !motionEnabled() || !onScreen(),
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
    <span aria-hidden="true" class={props.class} style={props.style}>
      <Show fallback={<span class="panabot-portrait" ref={draw} />} when={customImage()}>
        {(src) => <img alt="" class="panabot-portrait-custom" draggable={false} src={src()} />}
      </Show>
    </span>
  );
}
