import { type ServerConfigStore } from './store';

export const featureFlagsSelectors = (s: ServerConfigStore) => s.featureFlags;

const EMPTY_PROVIDERS: string[] = [];

/**
 * Aico capability gate (operator flags, default off). The server enforces these; the
 * client only hides entry points so users never reach a refused feature.
 */
export const capabilitySelectors = {
  expertise: (s: ServerConfigStore) => s.featureFlags.enableExpertise === true,
  goals: (s: ServerConfigStore) => s.featureFlags.enableGoals === true,
  projects: (s: ServerConfigStore) => s.featureFlags.enableProjects === true,
};

export const serverConfigSelectors = {
  agentIdentityProviders: (s: ServerConfigStore) =>
    s.serverConfig.agentIdentityProviders ?? EMPTY_PROVIDERS,
  disableEmailPassword: (s: ServerConfigStore) => s.serverConfig.disableEmailPassword || false,
  enableArtboard: (s: ServerConfigStore) => s.featureFlags.enableArtboard === true,
  enableBusinessFeatures: (s: ServerConfigStore) => s.serverConfig.enableBusinessFeatures || false,
  enableEmailVerification: (s: ServerConfigStore) =>
    s.serverConfig.enableEmailVerification || false,
  enableCloudSandbox: (s: ServerConfigStore) => s.serverConfig.enableCloudSandbox || false,
  enableComposio: (s: ServerConfigStore) => s.serverConfig.enableComposio || false,
  /** Runtime flag `dashboard`: dashboards, widget previews and the builtin-dashboard tool. */
  enableChannels: (s: ServerConfigStore) => s.featureFlags.enableChannels === true,
  enableDashboard: (s: ServerConfigStore) => s.featureFlags.enableDashboard === true,
  /** Runtime flag `managed_cloud_device`: the entry that creates a managed cloud device. */
  enableManagedCloudDevice: (s: ServerConfigStore) =>
    s.featureFlags.enableManagedCloudDevice === true,
  enableGatewayMode: (s: ServerConfigStore) => s.serverConfig.enableGatewayMode || false,
  enableTopicPreview: (s: ServerConfigStore) => s.featureFlags.enableTopicPreview === true,
  enableLobehubSkill: (s: ServerConfigStore) => s.serverConfig.enableLobehubSkill || false,
  enableMagicLink: (s: ServerConfigStore) => s.serverConfig.enableMagicLink || false,
  /** Runtime flag `mcp_apps`: MCP Apps views in the conversation. */
  enableMcpApps: (s: ServerConfigStore) => s.featureFlags.enableMcpApps === true,
  enableWebhook: (s: ServerConfigStore) => s.featureFlags.enableWebhook === true,
  enableAgentKnowledgeSpace: (s: ServerConfigStore) =>
    s.featureFlags.enableAgentKnowledgeSpace === true,
  enableMarketTrustedClient: (s: ServerConfigStore) =>
    s.serverConfig.enableMarketTrustedClient || false,
  enableWorkspacePageCollab: (s: ServerConfigStore) =>
    s.serverConfig.enableWorkspacePageCollab || false,
  enableUploadFileToServer: (s: ServerConfigStore) => s.serverConfig.enableUploadFileToServer,
  enableMultimodalUnderstanding: (s: ServerConfigStore) =>
    s.serverConfig.enableMultimodalUnderstanding || false,
  enabledTelemetryChat: (s: ServerConfigStore) => s.serverConfig.telemetry.langfuse || false,
  isMobile: (s: ServerConfigStore) => s.isMobile || false,
  oAuthSSOProviders: (s: ServerConfigStore) => s.serverConfig.oAuthSSOProviders,
  oidcIssuer: (s: ServerConfigStore) => s.serverConfig.oidcIssuer,
  sandbox: (s: ServerConfigStore) => s.serverConfig.sandbox ?? 'market',
  multimodalUnderstanding: (s: ServerConfigStore) => s.serverConfig.multimodalUnderstanding,
};
