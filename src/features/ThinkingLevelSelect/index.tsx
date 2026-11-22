'use client';

import { Flexbox } from '@lobehub/ui';
import { Select, type SelectProps } from '@lobehub/ui/base-ui';
import { createStaticStyles } from 'antd-style';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useThinkingLevel } from './useThinkingLevel';

export { useSupportsReasoningEffort } from './useThinkingLevel';

const styles = createStaticStyles(({ css, cssVar }) => ({
  label: css`
    font-size: 12px;
    line-height: 1;
    color: ${cssVar.colorTextTertiary};
    white-space: nowrap;
  `,
}));

export interface ThinkingLevelSelectProps {
  agentId: string;
  className?: string;
  disabled?: boolean;
  /** Visible label rendered before the select; omit for the compact composer form. */
  label?: ReactNode;
  model?: string;
  provider?: string;
  size?: SelectProps['size'];
  variant?: SelectProps['variant'];
}

/**
 * Thinking level of one agent, shown only when the selected model advertises
 * `reasoningEffort` in extendParams. Used by the composer action bar and the
 * Agent Profile.
 */
const ThinkingLevelSelect = memo<ThinkingLevelSelectProps>(
  ({
    agentId,
    className,
    disabled,
    label,
    model,
    provider,
    size = 'small',
    variant = 'borderless',
  }) => {
    const { t } = useTranslation('setting');
    const { options, setValue, supported, value } = useThinkingLevel(agentId, model, provider);

    if (!supported) return null;

    return (
      <Flexbox horizontal align={'center'} gap={8} title={t('settingModel.reasoningEffort.title')}>
        {label ? <span className={styles.label}>{label}</span> : null}
        <Select
          className={className}
          disabled={disabled}
          options={options}
          size={size}
          value={value}
          variant={variant}
          onChange={setValue}
        />
      </Flexbox>
    );
  },
);

ThinkingLevelSelect.displayName = 'ThinkingLevelSelect';

export default ThinkingLevelSelect;
