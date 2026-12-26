import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';

export const styles = stylex.create({
  sentenceGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    marginBlockStart: '4px',
  },
  sentenceHint: {
    fontSize: '12px',
    lineHeight: 1.6,
    color: cssVar.colorTextTertiary,
  },
  sentenceInput: {
    resize: 'none',

    overflowY: 'hidden',

    boxSizing: 'border-box',
    width: '100%',
    minHeight: '44px',
    maxHeight: '154px',
    paddingBlock: '8px',
    paddingInline: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      'default': cssVar.colorBorder,
      ':focus': cssVar.colorPrimary,
      ':hover': cssVar.colorTextTertiary,
    },
    borderRadius: cssVar.borderRadius,

    fontFamily: 'inherit',
    fontSize: '14px',
    lineHeight: '24px',
    color: cssVar.colorText,
    textAlign: 'start',

    backgroundColor: cssVar.colorFillQuaternary,
    outline: {
      'default': null,
      ':focus-visible': `2px solid ${cssVar.colorPrimary}`,
    },
    outlineOffset: '1px',
  },
  sentenceLabel: {
    fontSize: '12px',
    fontWeight: 500,
    color: cssVar.colorTextSecondary,
  },
});
