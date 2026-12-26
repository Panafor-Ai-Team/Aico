'use client';

import { useAgentStore } from '@/store/agent';
import { builtinAgentSelectors } from '@/store/agent/selectors';

import {
  type AicoBillingChatBlockReason,
  canChatWithBillingSource,
  getBillingChatBlockReason,
} from './types';
import { useAicoBillingSources } from './useAicoBillingSources';

export type AicoBillingChatGate = {
  blocked: boolean;
  blockReason: AicoBillingChatBlockReason | null;
  /** Wallets are still being read: Send is held, but nothing is wrong yet. */
  loadFailed?: boolean;
  loading: boolean;
  retry?: () => void;
  showTrialCta: boolean;
  trialActive: boolean;
  trialAvailable: boolean;
};

export const useAicoBillingChatGate = (agentId?: string): AicoBillingChatGate => {
  const { activeSource, data, error, isLoading, mutate } = useAicoBillingSources();
  const inboxAgentId = useAgentStore(builtinAgentSelectors.inboxAgentId);

  if (isLoading || !data || !activeSource) {
    const loadFailed = !isLoading && (data ? data.sources.length === 0 : Boolean(error));
    return {
      blocked: true,
      blockReason: null,
      loading: !loadFailed,
      loadFailed,
      retry: loadFailed
        ? () => {
            void mutate().catch(() => {
              /* SWR exposes the failure through error. */
            });
          }
        : undefined,
      showTrialCta: false,
      trialActive: Boolean(data?.trialActive),
      trialAvailable: Boolean(data?.trialAvailable),
    };
  }

  const trialActive = Boolean(data.trialActive);
  const trialAvailable = Boolean(data.trialAvailable);
  const isPanayarAgent = Boolean(agentId && inboxAgentId && agentId === inboxAgentId);
  const panayarSubsidyAvailable = isPanayarAgent && Boolean(data.panayarSubsidyAvailable);
  const blockReason = getBillingChatBlockReason(activeSource, {
    panayarSubsidyAvailable,
    trialActive,
  });
  const blocked = !canChatWithBillingSource(activeSource, {
    panayarSubsidyAvailable,
    trialActive,
  });

  return {
    blocked,
    blockReason,
    loading: false,
    showTrialCta:
      blocked &&
      activeSource.source === 'personal' &&
      trialAvailable &&
      (blockReason === 'PERSONAL_FUNDS_UNAVAILABLE' || blockReason === 'MANAGED_KEY_UNAVAILABLE'),
    trialActive,
    trialAvailable,
  };
};
