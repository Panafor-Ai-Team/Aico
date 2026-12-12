import { ACTIVATE_TOOLS_AUDIT, activateToolsAudit } from '@lobechat/builtin-tool-activator';
import {
  AGENT_ACCOUNT_OUTBOUND_AUDIT,
  agentAccountOutboundAudit,
} from '@lobechat/builtin-tool-agent-account';
import { CLOUD_SANDBOX_DELETE_AUDIT, deleteFilesAudit } from '@lobechat/builtin-tool-cloud-sandbox';
import { createDryRunAudit, DASHBOARD_DRY_RUN_AUDIT } from '@lobechat/builtin-tool-dashboard';
import {
  IMAGE_GENERATION_CONFIRM_AUDIT,
  imageGenerationModelConfirmAudit,
} from '@lobechat/builtin-tool-image-generation';
import { pathScopeAudit } from '@lobechat/builtin-tool-local-system';
import {
  VIDEO_GENERATION_CONFIRM_AUDIT,
  videoGenerationSettingsConfirmAudit,
} from '@lobechat/builtin-tool-video-generation';
import { type DynamicInterventionResolver } from '@lobechat/types';

/**
 * Server AgentRuntime loads these audits. Chat image / video generation runs on
 * the server when DEVICE_GATEWAY is unset; without these entries the dynamic
 * intervention falls back to `default: 'never'`, so the confirm card never opens.
 */
export const dynamicInterventionAudits: Record<string, DynamicInterventionResolver> = {
  // Without a version loader this asks the user for every dry run; hosts that
  // can read the version (agent runtime service, client streaming executor)
  // register a loader-backed audit under the same key.
  [DASHBOARD_DRY_RUN_AUDIT]: createDryRunAudit(),
  [ACTIVATE_TOOLS_AUDIT]: activateToolsAudit,
  [AGENT_ACCOUNT_OUTBOUND_AUDIT]: agentAccountOutboundAudit,
  // Permanent deletion asks, unless the storage service will itself refuse
  // anything that is not a dependency, cache or build output.
  [CLOUD_SANDBOX_DELETE_AUDIT]: deleteFilesAudit,
  [IMAGE_GENERATION_CONFIRM_AUDIT]: imageGenerationModelConfirmAudit,
  [VIDEO_GENERATION_CONFIRM_AUDIT]: videoGenerationSettingsConfirmAudit,
  pathScopeAudit,
};
