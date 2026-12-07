export const portraitOptions = {
  face: ['eyes', 'mouth'],
  glasses: ['none', 'round', 'square', 'shades'],
  hat: ['none', 'beanie', 'beret', 'crown', 'party'],
  type: [
    'clover',
    'flower',
    'triangle',
    'square',
    'blob',
    'ghost',
    'circle',
    'drop',
    'star',
    'droid',
    'mech',
    'alien',
    'hexagon',
    'cat',
    'cloud',
    'pill',
    'pebble',
    'puddle',
  ],
} as const;

export const portraitColors = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#06b6d4',
  '#6366f1',
  '#f97316',
  '#ec4899',
  '#64748b',
] as const;

export const PORTRAIT_COLOR_PATTERN = /^#[\dA-F]{6}$/iu;
export const PORTRAIT_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u;
export const PORTRAIT_IMAGE_MAX_LENGTH = 220_000;

export type PanabotPortrait = {
  [Option in keyof typeof portraitOptions]?: (typeof portraitOptions)[Option][number];
} & {
  color?: string;
  customImage?: string;
};
