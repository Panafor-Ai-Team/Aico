import { type Direction, getDrawerMotionConfig } from '@lobehub/ui';

// DrawerPopup anchors "left" at inline-start in both layouts. Its motion uses physical x offsets.
export const getSideBarDrawerPlacement = (direction: Direction) => ({
  motionProps: direction === 'rtl' ? getDrawerMotionConfig('right') : undefined,
  placement: 'left' as const,
});
