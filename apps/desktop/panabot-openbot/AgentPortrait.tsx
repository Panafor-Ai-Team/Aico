import type { AvatarMood } from '@openbot/brand/bloub-avatar-motion';
import { createEffect, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';

import { avatarLook, mountPortrait } from './avatars/render.js';

export const [portraitTheme, setPortraitTheme] = createSignal<'light' | 'dark'>('light');

export function AgentPortrait(props: {
  class: string;
  mood: AvatarMood;
  seed: string;
  style?: Record<string, string>;
}) {
  const look = createMemo(() => avatarLook(props.seed));
  const [onScreen, setOnScreen] = createSignal(false);
  const [motionEnabled, setMotionEnabled] = createSignal(false);
  const [reacting, setReacting] = createSignal(false);
  const motionReady = () => motionEnabled() && onScreen();
  const live = () => motionReady() && reacting();

  const draw = (element: HTMLSpanElement) => {
    const portrait = mountPortrait(element);
    onSettled(() => {
      const media = window.matchMedia('(prefers-reduced-motion: reduce)');
      const syncMotion = () => setMotionEnabled(!document.hidden && !media.matches);
      const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
      const hero = element.closest('.agent-chat-empty-avatar');
      let reactionTimer: number | undefined;
      const reactToPointer = () => {
        if (!motionReady() || reactionTimer !== undefined) return;
        setReacting(true);
        reactionTimer = window.setTimeout(() => {
          reactionTimer = undefined;
          setReacting(false);
        }, 900);
      };

      observer.observe(element);
      syncMotion();
      media.addEventListener('change', syncMotion);
      document.addEventListener('visibilitychange', syncMotion);
      hero?.addEventListener('pointerenter', reactToPointer);
      return () => {
        observer.disconnect();
        media.removeEventListener('change', syncMotion);
        document.removeEventListener('visibilitychange', syncMotion);
        hero?.removeEventListener('pointerenter', reactToPointer);
        window.clearTimeout(reactionTimer);
      };
    });
    createEffect(
      () => {
        const busy = props.mood === 'working' || props.mood === 'connecting';
        return {
          look: look(),
          paused: !live(),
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
      <span
        class="panabot-portrait"
        data-motion-ready={motionReady() ? '' : undefined}
        data-reacting={live() ? '' : undefined}
        ref={draw}
      />
    </span>
  );
}
