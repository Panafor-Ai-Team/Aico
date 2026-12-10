'use client';

import { Flexbox, Select } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';

const styles = stylex.create({
  label: {
    color: cssVar.colorTextTertiary,
    fontSize: 12,
    lineHeight: 1.6,
  },
  select: {
    width: '100%',
  },
});

export interface GenerationSettingOption {
  label: string;
  value: string;
}

interface GenerationSettingFieldProps {
  disabled?: boolean;
  label: string;
  onChange: (value: string) => void;
  options: GenerationSettingOption[];
  value: string;
}

/** One labelled choice (quality, size, duration…) on a generation confirm card. */
const GenerationSettingField = memo<GenerationSettingFieldProps>(
  ({ disabled, label, onChange, options, value }) => (
    <Flexbox flex={1} gap={4} style={{ minWidth: 120 }}>
      <div {...stylex.props(styles.label)}>{label}</div>
      <Select
        {...stylex.props(styles.select)}
        disabled={disabled}
        options={options}
        size={'small'}
        value={value}
        variant={'filled'}
        onChange={(next: unknown) => {
          if (typeof next === 'string') onChange(next);
        }}
      />
    </Flexbox>
  ),
);

GenerationSettingField.displayName = 'GenerationSettingField';

export default GenerationSettingField;
