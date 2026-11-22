'use client';

import { Flexbox } from '@lobehub/ui';
import { createStaticStyles } from 'antd-style';
import { memo } from 'react';

import { useAgentId } from '@/features/ChatInput/hooks/useAgentId';
import ThinkingLevelSelect, { useSupportsReasoningEffort } from '@/features/ThinkingLevelSelect';

import { useAgentModelSelection } from '../../hooks/useAgentModelSelection';
import { useActionBarContext } from '../context';
import { useParamsModelConfig } from '../Params/useParamsModelConfig';

const styles = createStaticStyles(({ css, cssVar }) => ({
  root: css`
    display: flex;
    align-items: center;
    height: var(--action-block-size, 32px);
    padding-inline: 2px;
  `,
  select: css`
    min-width: 96px;

    /* Match the compact action-bar footprint next to the model icon */
    .ant-select-selector {
      border-radius: 16px !important;
      background: transparent !important;
    }

    &:hover .ant-select-selector {
      background: ${cssVar.colorFillSecondary} !important;
    }
  `,
}));

/**
 * Inline thinking-level control shown beside the model picker when the selected
 * model advertises `reasoningEffort` in extendParams. Writes
 * `chatConfig.reasoningEffort` → wire `reasoning_effort`.
 */
const ReasoningEffort = memo(() => {
  const { actionSize } = useActionBarContext();
  const blockSize = actionSize?.blockSize ?? 32;
  const agentId = useAgentId();
  const { canSelectModel } = useAgentModelSelection(agentId);
  const { model, provider } = useParamsModelConfig(agentId);
  const supportsReasoningEffort = useSupportsReasoningEffort(model, provider);

  if (!supportsReasoningEffort) return null;

  return (
    <Flexbox
      className={styles.root}
      style={{ ['--action-block-size' as string]: `${blockSize}px` }}
    >
      <ThinkingLevelSelect
        agentId={agentId}
        className={styles.select}
        disabled={!canSelectModel}
        model={model}
        provider={provider}
      />
    </Flexbox>
  );
});

ReasoningEffort.displayName = 'ReasoningEffort';

export default ReasoningEffort;
