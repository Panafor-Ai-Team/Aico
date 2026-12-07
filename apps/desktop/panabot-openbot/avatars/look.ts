import { botAvatarTypes } from 'bot-avatars';

import type { PanabotPortrait } from '../../src/common/panabot/contracts';
import type { BotProps } from './Bot';
import { type ExtraId, EXTRAS } from './extras';

const decorations: (ExtraId | null)[] = [
  null,
  null,
  null,
  ...EXTRAS.map(({ id }) => id).filter((id) => id !== 'nameplate' && id !== 'zzz'),
];

// The local repository assigns a random UUID once. Keep the look independent
// of the agent's name, list position, current task and the number of agents.
export function avatarLook(seed: string, portrait?: PanabotPortrait | null) {
  let bits = 2166136261;
  for (const char of seed) bits = Math.imul(bits ^ char.charCodeAt(0), 16777619);
  bits >>>= 0;
  function pick<T>(options: readonly T[]): T {
    const index = bits % options.length;
    bits = Math.floor(bits / options.length);
    return options[index];
  }
  const type = pick(botAvatarTypes);
  const face = pick(['eyes', 'mouth'] as const);
  const hat = pick(['none', 'none', 'beanie', 'beret', 'crown', 'party'] as const);
  const glasses = pick(['none', 'none', 'none', 'round', 'square', 'shades'] as const);
  const extra = pick(decorations);
  const headphones = hat === 'none' && pick([true, false, false]);
  const bowTie = pick([true, false, false, false]);
  return {
    type: portrait?.type ?? type,
    face: portrait?.face ?? face,
    hat: portrait?.hat ?? hat,
    glasses: portrait?.glasses ?? glasses,
    bowTie,
    extras: extra ? [extra] : [],
    ...(portrait?.color && { color: portrait.color }),
    headphones: (portrait?.hat ?? hat) === 'none' && headphones,
  } satisfies BotProps;
}
