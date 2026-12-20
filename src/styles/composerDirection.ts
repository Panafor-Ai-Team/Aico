// oxlint-disable-next-line stylex-migration/no-emotion-styles -- Lexical creates the paragraphs.
import { createStaticStyles } from '@lobehub/ui';

// Browser writing tools can keep data-auto-dir and physical alignment from
// the previous draft. Prefer the explicit direction even on the first key.
const styles = createStaticStyles(({ css }) => ({
  composer: css`
    &[data-auto-dir][dir='rtl'],
    [contenteditable][data-auto-dir] > p[dir='rtl'] {
      direction: rtl !important;
      text-align: start !important;
    }

    &[data-auto-dir][dir='ltr'],
    [contenteditable][data-auto-dir] > p[dir='ltr'] {
      direction: ltr !important;
      text-align: start !important;
    }
  `,
}));

export const composerDirectionClassName = styles.composer;
