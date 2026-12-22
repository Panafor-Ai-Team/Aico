import { useUploadFiles } from '@/components/DragUploadZone';
import { useLocalDragUpload } from '@/components/DragUploadZone/useLocalDragUpload';
import { useAgentStore } from '@/store/agent';
import { agentByIdSelectors } from '@/store/agent/selectors';

import { useResolvedHomeAgentId } from '../AgentSelect/useResolvedHomeAgentId';
import { HOME_UPLOAD_CONTEXT_KEY } from './constants';

// The visible personal chat owns the full scroll viewport, including space around the composer.
export const useHomeFileDrop = (disabled: boolean) => {
  const { agentId } = useResolvedHomeAgentId();
  // Get agent's model info for vision support check. Falls back to an empty
  // id while the agent id resolves; the selectors return DEFAULT_MODEL /
  // DEFAULT_PROVIDER for unknown ids.
  const resolvedAgentId = agentId ?? '';
  const model = useAgentStore((s) => agentByIdSelectors.getAgentModelById(resolvedAgentId)(s));
  const provider = useAgentStore((s) =>
    agentByIdSelectors.getAgentModelProviderById(resolvedAgentId)(s),
  );
  const { handleUploadFiles } = useUploadFiles({
    agentId: resolvedAgentId,
    contextKey: HOME_UPLOAD_CONTEXT_KEY,
    model,
    provider,
  });

  const { getContainerProps } = useLocalDragUpload({ disabled, onUploadFiles: handleUploadFiles });
  return getContainerProps();
};
