import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';

const dotBounce = stylex.keyframes({
  '0%': { opacity: 0.35, transform: 'translateY(0)' },
  '40%': { opacity: 1, transform: 'translateY(-4px)' },
  '80%': { opacity: 0.35, transform: 'translateY(0)' },
  '100%': { opacity: 0.35, transform: 'translateY(0)' },
});

const waveHand = stylex.keyframes({
  '0%': { transform: 'rotate(0deg)' },
  '20%': { transform: 'rotate(14deg)' },
  '45%': { transform: 'rotate(-8deg)' },
  '70%': { transform: 'rotate(10deg)' },
  '100%': { transform: 'rotate(0deg)' },
});

const msgIn = stylex.keyframes({
  '0%': { opacity: 0, transform: 'translateY(6px)' },
  '100%': { opacity: 1, transform: 'translateY(0)' },
});

const popConfirm = stylex.keyframes({
  '0%': { transform: 'scale(0.94)' },
  '55%': { transform: 'scale(1.05)' },
  '100%': { transform: 'scale(1)' },
});

export const styles = stylex.create({
  assistantBody: {
    display: 'flex',
    flex: 1,
    flexDirection: 'column',
    gap: '12px',

    minWidth: 0,

    fontSize: '14px',
    lineHeight: 1.75,
    color: cssVar.colorText,
  },
  avatar: {
    display: 'inline-flex',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',

    width: '32px',
    height: '32px',
    marginBlockStart: '2px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,

    backgroundColor: cssVar.colorFillQuaternary,
  },
  badge: {
    display: 'inline-flex',
    alignSelf: 'flex-start',

    paddingBlock: '2px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: '999px',

    fontSize: '12px',
    fontWeight: 500,
    color: cssVar.colorTextSecondary,

    backgroundColor: cssVar.colorFillQuaternary,
  },
  chatDock: {
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    gap: '12px',

    paddingBlockStart: '12px',
    borderBlockStartWidth: '1px',
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: cssVar.colorBorderSecondary,
  },
  chatFeed: {
    scrollBehavior: 'smooth',

    overflowY: 'auto',
    display: 'flex',
    flex: 1,
    flexDirection: 'column',
    gap: '16px',

    minHeight: '260px',
    maxHeight: '52vh',
    paddingBlockStart: '12px',
    paddingBlockEnd: '16px',
    paddingInlineEnd: '4px',
  },
  chatHeader: {
    display: 'flex',
    flexShrink: 0,
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'space-between',

    paddingBlockEnd: '12px',
    borderBlockEndWidth: '1px',
    borderBlockEndStyle: 'solid',
    borderBlockEndColor: cssVar.colorBorderSecondary,
  },
  chatIdentity: {
    display: 'flex',
    gap: '12px',
    alignItems: 'center',
    minWidth: 0,
  },
  chatPill: {
    cursor: 'pointer',

    overflow: 'hidden',
    display: 'inline-flex',
    gap: '8px',
    alignItems: 'center',

    maxWidth: '100%',
    height: '38px',
    paddingBlock: 0,
    paddingInline: '16px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      'default': cssVar.colorBorder,
      ':hover': cssVar.colorTextTertiary,
    },
    borderRadius: '999px',

    fontFamily: 'inherit',
    fontSize: '14px',
    fontWeight: 500,
    color: cssVar.colorText,
    textAlign: 'start',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',

    backgroundColor: {
      'default': cssVar.colorFillQuaternary,
      ':hover': cssVar.colorFillTertiary,
    },
    outline: {
      'default': null,
      ':focus-visible': `2px solid ${cssVar.colorPrimary}`,
    },
    outlineOffset: '2px',
  },
  chatPillDashed: {
    borderStyle: 'dashed',
    color: cssVar.colorTextSecondary,
    backgroundColor: {
      'default': 'transparent',
      ':hover': cssVar.colorFillQuaternary,
    },
  },
  chatRoot: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    width: '100%',
  },
  choiceBtn: {
    cursor: {
      'default': 'pointer',
      ':disabled': 'not-allowed',
    },

    display: 'inline-flex',
    flexShrink: 0,
    gap: '8px',
    alignItems: 'center',
    justifyContent: 'center',

    height: '48px',
    paddingBlock: 0,
    paddingInline: '24px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderRadius: '999px',

    fontFamily: 'inherit',
    fontSize: '14px',
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',

    opacity: {
      'default': 1,
      ':disabled': 0.45,
    },
    outline: {
      'default': null,
      ':focus-visible': `2px solid ${cssVar.colorPrimary}`,
    },
    outlineOffset: '2px',

    transitionProperty: 'transform, background-color, border-color, color, opacity',
    transitionDuration: '150ms',
    transitionTimingFunction: 'ease',
  },
  choiceBtnNo: {
    minWidth: '144px',
    borderColor: {
      'default': cssVar.colorBorder,
      ':hover': cssVar.colorTextTertiary,
    },
    fontWeight: 500,
    color: {
      'default': cssVar.colorTextSecondary,
      ':hover': cssVar.colorText,
    },
    backgroundColor: {
      'default': 'transparent',
      ':hover': cssVar.colorFillQuaternary,
    },
  },
  choiceBtnYes: {
    minWidth: '176px',
    borderColor: cssVar.colorPrimary,
    color: cssVar.colorBgContainer,
    backgroundColor: {
      'default': cssVar.colorPrimary,
      ':hover': cssVar.colorPrimaryHover,
    },
    transform: {
      'default': 'translateY(0)',
      ':hover': 'translateY(-1px)',
    },
  },
  choicePair: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px',
    alignItems: 'center',
    marginBlockStart: '4px',
  },
  composerBox: {
    display: 'flex',
    gap: '8px',
    alignItems: 'flex-end',

    paddingBlock: '6px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorder,
    borderRadius: cssVar.borderRadiusLG,

    backgroundColor: cssVar.colorFillQuaternary,
  },
  composerInput: {
    resize: 'none',

    overflowY: 'hidden',
    flex: 1,

    minWidth: 0,
    minHeight: '36px',
    maxHeight: '112px',
    paddingBlock: '6px',
    paddingInline: '2px',
    borderWidth: 0,

    fontFamily: 'inherit',
    fontSize: '14px',
    lineHeight: '22px',
    color: cssVar.colorText,
    textAlign: 'start',

    backgroundColor: 'transparent',
    outline: {
      'default': null,
      ':focus-visible': `2px solid ${cssVar.colorPrimary}`,
    },
    outlineOffset: '2px',
  },
  copyBtn: {
    whiteSpace: 'nowrap',
  },
  copyBtnCopied: {
    borderColor: cssVar.colorSuccessBorder,
    color: cssVar.colorSuccessText,
    backgroundColor: cssVar.colorSuccessBg,
    animationName: {
      'default': popConfirm,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '280ms',
    animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerActions: {
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
  },
  kbdHint: {
    display: 'inline-flex',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',

    minWidth: '18px',
    height: '18px',
    paddingBlock: 0,
    paddingInline: '4px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorder,
    borderRadius: '4px',

    fontFamily: cssVar.fontFamilyCode,
    fontSize: '12px',
    lineHeight: 1,
    color: cssVar.colorTextTertiary,

    backgroundColor: cssVar.colorBgContainer,
  },
  msgRow: {
    display: 'flex',
    gap: '12px',
    alignItems: 'flex-start',
    animationName: {
      'default': msgIn,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '200ms',
    animationTimingFunction: 'ease-out',
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  promptBlock: {
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorder,
    borderRadius: cssVar.borderRadiusLG,
    backgroundColor: cssVar.colorFillTertiary,
  },
  promptBody: {
    marginBlock: 0,
    marginInline: 0,
    paddingBlock: '16px',
    paddingInline: '16px',

    fontFamily: 'inherit',
    fontSize: '14px',
    lineHeight: 1.8,
    color: cssVar.colorText,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  promptHead: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'space-between',

    paddingBlock: '12px',
    paddingInline: '16px',
    borderBlockEndWidth: '1px',
    borderBlockEndStyle: 'solid',
    borderBlockEndColor: cssVar.colorBorderSecondary,
  },
  recAddBtn: {
    cursor: 'pointer',

    display: 'inline-flex',
    flexShrink: 0,
    gap: '6px',
    alignItems: 'center',
    justifyContent: 'center',

    height: '32px',
    paddingBlock: 0,
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      'default': cssVar.colorBorder,
      ':hover': cssVar.colorTextTertiary,
    },
    borderRadius: '999px',

    fontFamily: 'inherit',
    fontSize: '12px',
    fontWeight: 600,
    color: cssVar.colorText,
    whiteSpace: 'nowrap',

    backgroundColor: {
      'default': cssVar.colorBgContainer,
      ':hover': cssVar.colorFillQuaternary,
    },
    outline: {
      'default': null,
      ':focus-visible': `2px solid ${cssVar.colorPrimary}`,
    },
    outlineOffset: '2px',
  },
  recAddBtnAdded: {
    borderColor: cssVar.colorSuccessBorder,
    color: cssVar.colorSuccessText,
    backgroundColor: cssVar.colorSuccessBg,
    animationName: {
      'default': popConfirm,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '280ms',
    animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
  recIcon: {
    display: 'inline-flex',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',

    width: '32px',
    height: '32px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,

    color: cssVar.colorTextSecondary,

    backgroundColor: cssVar.colorBgContainer,
  },
  recInfo: {
    display: 'flex',
    flex: 1,
    flexDirection: 'column',
    gap: '2px',
    minWidth: 0,
  },
  recKindTag: {
    flexShrink: 0,

    paddingBlock: '2px',
    paddingInline: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: '999px',

    fontSize: '12px',
    fontWeight: 500,
    color: cssVar.colorTextTertiary,
    whiteSpace: 'nowrap',

    backgroundColor: cssVar.colorBgContainer,
  },
  recList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  recMain: {
    display: 'flex',
    flex: 1,
    gap: '12px',
    alignItems: 'center',
    minWidth: 0,
  },
  recRow: {
    display: 'flex',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'space-between',

    paddingBlock: '12px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,

    backgroundColor: cssVar.colorFillQuaternary,
  },
  recRowAdded: {
    borderColor: cssVar.colorSuccessBorder,
  },
  recSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  recSub: {
    overflow: 'hidden',
    fontSize: '12px',
    color: cssVar.colorTextSecondary,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  recTitle: {
    overflow: 'hidden',
    fontSize: '14px',
    fontWeight: 600,
    color: cssVar.colorText,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  recTitleLine: {
    display: 'flex',
    gap: '6px',
    alignItems: 'center',
    minWidth: 0,
  },
  resetButton: {
    cursor: 'pointer',

    paddingBlock: '4px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      'default': cssVar.colorBorderSecondary,
      ':hover': cssVar.colorBorder,
    },
    borderRadius: '999px',

    fontFamily: 'inherit',
    fontSize: '12px',
    color: {
      'default': cssVar.colorTextTertiary,
      ':hover': cssVar.colorText,
    },

    backgroundColor: 'transparent',
  },
  skipButton: {
    minWidth: '108px',
    fontVariantNumeric: 'tabular-nums',
  },
  srOnly: {
    position: 'absolute',

    overflow: 'hidden',

    width: '1px',
    height: '1px',
    marginBlock: '-1px',
    marginInline: '-1px',
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,

    whiteSpace: 'nowrap',

    clipPath: 'inset(50%)',
  },
  suggestionsRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
  },
  timeCue: {
    display: 'inline-flex',
    gap: '6px',
    alignItems: 'center',
    fontSize: '12px',
    color: cssVar.colorTextTertiary,
  },
  typingDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    backgroundColor: cssVar.colorTextSecondary,
    animationName: {
      'default': dotBounce,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '300ms',
    animationDirection: 'alternate',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
  },
  typingDotDelay1: {
    animationDelay: '100ms',
  },
  typingDotDelay2: {
    animationDelay: '200ms',
  },
  typingPill: {
    display: 'inline-flex',
    gap: '6px',
    alignItems: 'center',

    height: '30px',
    paddingBlock: '4px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: '999px',

    backgroundColor: cssVar.colorFillQuaternary,
  },
  userBubble: {
    maxWidth: '82%',
    paddingBlock: '12px',
    paddingInline: '16px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadiusLG,

    fontSize: '14px',
    lineHeight: 1.7,
    color: cssVar.colorText,
    whiteSpace: 'pre-wrap',

    backgroundColor: cssVar.colorFillTertiary,
  },
  wave: {
    display: 'inline-block',
    transformOrigin: '70% 70%',
    animationName: {
      'default': waveHand,
      '@media (prefers-reduced-motion: reduce)': 'none',
    },
    animationDuration: '300ms',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 2,
  },
});
