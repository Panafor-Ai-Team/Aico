import * as stylex from '@stylexjs/stylex';
import { type CSSProperties, memo } from 'react';

export const PANACHAT_OUTER_ARCH_D = 'M26 214 V136 A102 102 0 0 1 230 136 V214';
export const PANACHAT_INNER_ARCH_D =
  'M58 224 V136 A70 70 0 0 1 174.10 83.3 Q173.8 94.5 162 99.34 A50 50 0 0 0 78 136 V190 Z';
export const PANACHAT_WAVE_D =
  'M82 213 L103 178 Q113 160 125 176 L139 195 Q151 209 163 194 L169 185';
export const PANACHAT_SPARKLE_LG_D =
  'M177 129 C180.230 142.870 182.130 144.770 196 148 C182.130 151.230 180.230 153.130 177 167 C173.770 153.130 171.870 151.230 158 148 C171.870 144.770 173.770 142.870 177 129 Z';
export const PANACHAT_SPARKLE_SM_D =
  'M196 171 C197.360 176.840 198.160 177.640 204 179 C198.160 180.360 197.360 181.160 196 187 C194.640 181.160 193.840 180.360 188 179 C193.840 177.640 194.640 176.840 196 171 Z';

export const PANACHAT_BRAND_COLORS = {
  amber: '#FFCB74',
  ink: '#111111',
  paper: '#F6F6F6',
} as const;

const wavePulse = stylex.keyframes({
  '0%': { opacity: 0.72 },
  '50%': { opacity: 1 },
  '100%': { opacity: 0.72 },
});

const sparkleTwinkle = stylex.keyframes({
  '0%': { opacity: 0.45, transform: 'scale(0.86)' },
  '50%': { opacity: 1, transform: 'scale(1.06)' },
  '100%': { opacity: 0.45, transform: 'scale(0.86)' },
});

const styles = stylex.create({
  sparkleLarge: {
    transformBox: 'fill-box',
    transformOrigin: 'center',
    animationName: { 'default': sparkleTwinkle, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: { 'default': '2.2s', '@media (prefers-reduced-motion: reduce)': '0s' },
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
  },
  sparkleSmall: {
    transformBox: 'fill-box',
    transformOrigin: 'center',
    animationName: { 'default': sparkleTwinkle, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: { 'default': '2.2s', '@media (prefers-reduced-motion: reduce)': '0s' },
    animationDelay: '0.65s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
  },
  svg: {
    direction: 'ltr',
    display: 'block',
    flexShrink: 0,
  },
  wave: {
    animationName: { 'default': wavePulse, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: { 'default': '2.2s', '@media (prefers-reduced-motion: reduce)': '0s' },
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
  },
});

export type PanaChatMarkVariant = 'mark-dark' | 'mark-light' | 'mono' | 'tile';

export interface PanaChatMarkProps {
  'animated'?: boolean;
  'aria-hidden'?: boolean;
  'aria-label'?: string;
  'className'?: string;
  'size'?: number | string;
  'style'?: CSSProperties;
  'variant'?: PanaChatMarkVariant;
}

export const resolvePanaChatMarkVariant = (isDark: boolean, type?: string): PanaChatMarkVariant => {
  if (type === 'mono') return 'mono';
  return isDark ? 'mark-dark' : 'mark-light';
};

export const getPanaChatMarkPalette = (variant: PanaChatMarkVariant) => {
  switch (variant) {
    case 'mark-dark': {
      return { arch: PANACHAT_BRAND_COLORS.paper, core: PANACHAT_BRAND_COLORS.amber };
    }
    case 'mark-light': {
      return { arch: PANACHAT_BRAND_COLORS.ink, core: PANACHAT_BRAND_COLORS.ink };
    }
    case 'mono': {
      return { arch: 'currentColor', core: 'currentColor' };
    }
    case 'tile': {
      return { arch: PANACHAT_BRAND_COLORS.ink, core: PANACHAT_BRAND_COLORS.ink };
    }
  }
};

export const PanaChatMark = memo<PanaChatMarkProps>(
  ({
    animated = false,
    'aria-hidden': ariaHidden,
    'aria-label': ariaLabel,
    className,
    size = 32,
    style,
    variant = 'tile',
  }) => {
    const isTile = variant === 'tile';
    const { arch, core } = getPanaChatMarkPalette(variant);
    const svgProps = stylex.props(styles.svg);
    const mergedClassName = [svgProps.className, className].filter(Boolean).join(' ');

    return (
      <svg
        aria-hidden={ariaHidden}
        aria-label={ariaHidden ? undefined : ariaLabel}
        className={mergedClassName}
        height={size}
        role={ariaHidden ? undefined : 'img'}
        style={{ ...svgProps.style, ...style }}
        viewBox={isTile ? '0 0 320 320' : '0 0 328 328'}
        width={size}
        xmlns={'http://www.w3.org/2000/svg'}
      >
        {isTile && <rect fill={PANACHAT_BRAND_COLORS.amber} height={320} rx={60} width={320} />}
        <g transform={isTile ? 'translate(32 36)' : 'translate(36 40)'}>
          <path
            d={PANACHAT_OUTER_ARCH_D}
            fill={'none'}
            stroke={arch}
            strokeLinecap={'round'}
            strokeWidth={20}
          />
          <path d={PANACHAT_INNER_ARCH_D} fill={arch} />
          <g fill={core}>
            <path
              {...(animated ? stylex.props(styles.wave) : {})}
              d={PANACHAT_WAVE_D}
              fill={'none'}
              stroke={core}
              strokeLinecap={'round'}
              strokeLinejoin={'round'}
              strokeWidth={16}
            />
            <path
              {...(animated ? stylex.props(styles.sparkleLarge) : {})}
              d={PANACHAT_SPARKLE_LG_D}
            />
            <path
              {...(animated ? stylex.props(styles.sparkleSmall) : {})}
              d={PANACHAT_SPARKLE_SM_D}
            />
          </g>
        </g>
      </svg>
    );
  },
);

PanaChatMark.displayName = 'PanaChatMark';
