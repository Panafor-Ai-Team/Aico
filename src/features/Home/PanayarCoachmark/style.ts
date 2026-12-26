import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';

const sketchDraw = stylex.keyframes({
  '0%': { strokeDashoffset: 460 },
  '100%': { strokeDashoffset: 0 },
});

const fadeInUp = stylex.keyframes({
  '0%': { opacity: 0, transform: 'translateY(6px)' },
  '100%': { opacity: 1, transform: 'translateY(0)' },
});

export const styles = stylex.create({
  calloutCard: {
    pointerEvents: 'auto',

    display: 'flex',
    flexDirection: 'column',
    gap: '12px',

    maxWidth: '340px',
    paddingBlock: '16px',
    paddingInline: '16px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorWarningBorder,
    borderRadius: cssVar.borderRadiusLG,

    backgroundColor: cssVar.colorBgElevated,
    boxShadow: cssVar.boxShadowSecondary,
    animationName: {
      'default': fadeInUp,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '240ms',
    animationTimingFunction: 'ease-out',
  },
  calloutFallbackHost: {
    pointerEvents: 'none',

    position: 'fixed',
    zIndex: 1100,
    insetBlockEnd: '20px',
    insetInlineStart: '50%',
    transform: 'translateX(-50%)',
  },
  calloutNote: {
    pointerEvents: 'auto',

    display: 'inline-flex',
    gap: '8px',
    alignItems: 'center',

    maxWidth: 'min(360px, calc(100vw - 32px))',
    paddingBlock: '6px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'dashed',
    borderColor: cssVar.colorWarning,
    borderRadius: cssVar.borderRadius,

    fontSize: '14px',
    fontWeight: 600,
    lineHeight: 1.5,
    color: cssVar.colorWarningText,

    backgroundColor: cssVar.colorBgElevated,
    boxShadow: cssVar.boxShadowSecondary,
    animationName: {
      'default': fadeInUp,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '240ms',
    animationTimingFunction: 'ease-out',
  },
  dismissIconBtn: {
    cursor: 'pointer',

    display: 'inline-flex',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',

    width: '22px',
    height: '22px',
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: '999px',

    color: {
      'default': cssVar.colorTextTertiary,
      ':hover': cssVar.colorText,
    },

    backgroundColor: {
      'default': 'transparent',
      ':hover': cssVar.colorFillTertiary,
    },
    outline: {
      'default': null,
      ':focus-visible': `2px solid ${cssVar.colorPrimary}`,
    },
    outlineOffset: '2px',
  },
  notePointerStack: {
    pointerEvents: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  notePointerStackEnd: {
    alignItems: 'flex-end',
  },
  notePointerStackStart: {
    alignItems: 'flex-start',
  },
  sketchPath: {
    stroke: cssVar.colorWarning,
    strokeDasharray: 460,
    strokeDashoffset: {
      'default': 460,
      '@media (prefers-reduced-motion: reduce)': 0,
    },
    animationName: {
      'default': sketchDraw,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '300ms',
    animationFillMode: 'forwards',
    animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
  sketchPathDelay: {
    stroke: cssVar.colorWarning,
    strokeDasharray: 320,
    strokeDashoffset: {
      'default': 320,
      '@media (prefers-reduced-motion: reduce)': 0,
    },
    animationName: {
      'default': sketchDraw,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDelay: '180ms',
    animationDuration: '280ms',
    animationFillMode: 'forwards',
    animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
});
