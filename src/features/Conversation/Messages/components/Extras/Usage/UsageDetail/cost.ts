import {
  BRANDING_PROVIDER,
  isManagedProviderId,
  isOfficialProvider,
} from '@lobechat/business-const';

interface UsageCostSource {
  /** Provider shown for the message, resolved from its model card. */
  provider: string;
  /**
   * The message ran on a server-default heterogeneous agent (Claude Code / Codex served by the
   * branding provider). Its `provider` is the CLI type or whichever model card matched the
   * model id, so it does not name the provider that served the run.
   */
  serverDefault?: boolean;
}

/**
 * Whether a message's usage may be shown as money (the cost view, per-token pricing, the `$`
 * footer). Usage served by the official or managed provider is shown in tokens only here
 * (managed π cost is shown by `MessageCostBadge`).
 */
export const canShowUsageCost = ({ provider, serverDefault }: UsageCostSource) => {
  const effectiveProvider = serverDefault ? BRANDING_PROVIDER : provider;
  return !isOfficialProvider(effectiveProvider) && !isManagedProviderId(effectiveProvider);
};
