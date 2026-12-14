import * as stylex from '@stylexjs/stylex';

// Lobe UI v6 places className on the field wrapper. Only the input slot
// matches :placeholder-shown, so keep localized prompts on the reading edge.
const styles = stylex.create({
  input: {
    direction: { 'default': null, ':placeholder-shown': 'inherit' },
    textAlign: 'start',
  },
});

export const emailInputClassNames = { input: stylex.props(styles.input).className };
