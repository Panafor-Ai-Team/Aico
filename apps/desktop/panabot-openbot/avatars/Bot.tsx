import {
  BOT_AVATAR_OVERSCAN,
  BOT_AVATAR_RISE,
  botAvatarPresets,
  type BotAvatarProps,
} from 'bot-avatars';
import { useLayoutEffect, useRef } from 'react';

import { playPortrait } from './animation';
import { type ExtraId, ExtrasLayer } from './extras';
import type { avatarLook } from './look';

export interface BotProps extends BotAvatarProps {
  color?: string;
  extras?: ExtraId[];
}

export function Bot({
  look,
  paused,
  state,
  theme,
}: {
  look: ReturnType<typeof avatarLook>;
  paused: boolean;
  state: NonNullable<BotProps['state']>;
  theme: 'dark' | 'light';
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const blink = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement>(null);
  useLayoutEffect(
    () => playPortrait(canvas.current!, blink.current!, image.current!, look, state, theme, paused),
    [look, paused, state, theme],
  );

  const preset = botAvatarPresets[look.type];
  const overscan = (BOT_AVATAR_OVERSCAN - 1) / 2;
  const layer = {
    extras: look.extras,
    color: look.color ?? preset.color,
    name: preset.label,
    paused,
    hat: look.hat,
  };

  return (
    <span
      className={theme === 'light' ? 'bx bx-light' : 'bx'}
      style={{ width: '100%', height: '100%' }}
    >
      <ExtrasLayer layer="behind" {...layer} />
      <span className="bx-body">
        <span
          className="panabot-portrait-viewport"
          style={{
            width: BOT_AVATAR_OVERSCAN * 100 + '%',
            height: BOT_AVATAR_OVERSCAN * 100 + '%',
            marginInline: -overscan * 100 + '%',
            marginTop: -(overscan + BOT_AVATAR_RISE) * 100 + '%',
            marginBottom: -(overscan - BOT_AVATAR_RISE) * 100 + '%',
          }}
        >
          <canvas
            data-bot-avatar={look.type}
            data-face={look.face}
            data-glasses={look.glasses}
            data-hat={look.hat}
            data-state={state}
            ref={canvas}
          />
          <canvas className="panabot-portrait-blink" ref={blink} />
          <img alt="" draggable={false} ref={image} />
        </span>
      </span>
      <ExtrasLayer layer="front" {...layer} />
    </span>
  );
}
