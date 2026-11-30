import { BotAvatar, botAvatarPresets, type BotAvatarProps } from 'bot-avatars';

import { type ExtraId, ExtrasLayer } from './extras';

export interface BotProps extends BotAvatarProps {
  /** Extra accessories to add around the bot (see extras.tsx). */
  extras?: ExtraId[];
  /** Text on the "nameplate" extra. Defaults to the shape's own name. */
  name?: string;
}

/**
 * A <BotAvatar> that can also wear the extra accessories. Every prop of
 * the package's component works unchanged; with no extras this renders
 * exactly that component and nothing else.
 */
export function Bot({
  extras = [],
  name,
  type = 'clover',
  color,
  size = 64,
  paused = false,
  hat = 'none',
  theme,
  ...rest
}: BotProps) {
  const avatar = (
    <BotAvatar
      color={color}
      hat={hat}
      paused={paused}
      size={size}
      theme={theme}
      type={type}
      {...rest}
    />
  );
  if (extras.length === 0) return avatar;

  const preset = botAvatarPresets[type];
  const side = typeof size === 'number' ? `${size}px` : size;
  const layer = { extras, color: color ?? preset.color, name: name || preset.label, paused, hat };

  return (
    <span
      className={theme === 'light' ? 'bx bx-light' : 'bx'}
      style={{ width: side, height: side }}
    >
      <ExtrasLayer layer="behind" {...layer} />
      <span className="bx-body">{avatar}</span>
      <ExtrasLayer layer="front" {...layer} />
    </span>
  );
}
