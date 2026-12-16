import { getDrawerMotionConfig } from '@lobehub/ui';
import { describe, expect, it } from 'vitest';

import { getSideBarDrawerPlacement } from './sideBarDrawerPlacement';

describe('sidebar drawer placement', () => {
  it.each([
    ['rtl', '100%'],
    ['ltr', '-100%'],
  ] as const)('opens from and closes toward the navigation edge in %s', (direction, x) => {
    const { motionProps, placement } = getSideBarDrawerPlacement(direction);

    expect(placement).toBe('left');
    expect(motionProps ?? getDrawerMotionConfig(placement)).toMatchObject({
      animate: { x: 0 },
      exit: { x },
      initial: { x },
    });
  });
});
