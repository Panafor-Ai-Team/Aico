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

export type PanabotPortrait = {
  [Option in keyof typeof portraitOptions]?: (typeof portraitOptions)[Option][number];
};
