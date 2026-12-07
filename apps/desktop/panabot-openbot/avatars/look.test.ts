import { botAvatarTypes } from 'bot-avatars';
import { describe, expect, it } from 'vitest';

import { portraitOptions } from '../../src/common/panabot/portrait';
import { avatarLook } from './look';

describe('PanaBot agent portraits', () => {
  it('keeps the profile picker in sync with every animated avatar shape and applies overrides immediately', () => {
    expect(new Set(portraitOptions.type)).toEqual(new Set(botAvatarTypes));
    const seed = 'existing-agent-profile';
    const original = avatarLook(seed);
    const portrait = {
      color: '#3b82f6',
      customImage: 'data:image/png;base64,iVBORw0KGgo=',
      face: 'mouth',
      glasses: 'round',
      hat: 'beret',
      type: 'ghost',
    } as const;
    const resolved = avatarLook(seed, portrait);
    expect(resolved).toMatchObject({
      color: '#3b82f6',
      face: 'mouth',
      glasses: 'round',
      hat: 'beret',
      headphones: false,
      type: 'ghost',
    });
    expect('customImage' in resolved).toBe(false);
    expect(avatarLook(seed, null)).toEqual(original);
  });
  it('keeps the appearance of an existing agent across releases', () => {
    expect(avatarLook('cb674258-f14a-4c63-bd69-30872c736f92')).toEqual({
      type: 'cat',
      face: 'eyes',
      hat: 'none',
      glasses: 'square',
      extras: ['aura'],
      bowTie: false,
      headphones: false,
    });
  });

  it('uses the whole supplied gallery and varies accessories for agents with the same shape', () => {
    const looks = Array.from({ length: 1024 }, (_, i) =>
      avatarLook(`410d0000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`),
    );
    expect(new Set(looks.map((look) => look.type))).toEqual(new Set(botAvatarTypes));
    expect(new Set(looks.map((look) => JSON.stringify(look))).size).toBeGreaterThan(256);
    expect(looks.some((look) => look.extras.length > 0)).toBe(true);
  });
});
