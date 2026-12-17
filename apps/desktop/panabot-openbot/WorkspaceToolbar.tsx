import { ArrowLeft, Button } from '@openbot/ui';
import { createEffect, Show } from 'solid-js';

import type { PanabotBot } from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { labelsFor } from './labels';
import { ModelPicker, type ModelSelection } from './ModelPicker';
import { resolveAvailableModelSelection } from './modelSelection';

export function WorkspaceToolbar(props: {
  agent?: PanabotBot;
  client: WorkspaceClient;
  defaultModel?: ModelSelection;
  error: () => void;
  groupsOpen?: boolean;
  onToggleGroups?: () => void;
  onToggleStudio?: () => void;
  selectWallet: (organizationId: string | null) => void;
  setDefaultModel: (value: ModelSelection) => void;
  state: EmbeddedWorkspace;
  studioOpen?: boolean;
  switchingWallet: boolean;
}) {
  const copy = () => labelsFor(props.state.locale);
  const selection = () =>
    resolveAvailableModelSelection(props.agent ?? props.defaultModel, props.state.models) ?? {
      model: props.state.models[0]?.id ?? '',
    };

  let lastAutoSwitchKey = '';

  function changeModel(selection: ModelSelection) {
    const agent = props.agent;
    if (!agent) {
      props.setDefaultModel(selection);
      return;
    }
    if (selection.model === agent.model && selection.reasoningEffort === agent.reasoningEffort)
      return;
    void props.client
      .command({
        ...selection,
        expectedRevision: agent.revision,
        id: agent.id,
        instructions: agent.instructions,
        name: agent.name,
        type: 'saveBot',
      })
      .catch(props.error);
  }

  // Automatically repair a bot or draft default whose model disappeared from the catalog.
  createEffect(
    () => ({
      agent: props.agent,
      commandPending: props.client.commandPending(),
      defaultModel: props.defaultModel,
      models: props.state.models,
      modelsLoading: props.state.modelsLoading,
      switchingWallet: props.switchingWallet,
    }),
    ({ agent, commandPending, defaultModel, models, modelsLoading, switchingWallet }) => {
      if (modelsLoading || models.length === 0 || switchingWallet) return;

      if (agent) {
        if (agent.archived || commandPending) return;
        if (models.some((item) => item.id === agent.model)) return;
        const next = resolveAvailableModelSelection(agent, models);
        if (!next?.model || next.model === agent.model) return;
        const key = `${agent.id}:${agent.revision}:${next.model}`;
        if (key === lastAutoSwitchKey) return;
        lastAutoSwitchKey = key;
        changeModel(next);
        return;
      }

      if (defaultModel && !models.some((item) => item.id === defaultModel.model)) {
        const next = resolveAvailableModelSelection(defaultModel, models);
        if (next?.model && next.model !== defaultModel.model) {
          props.setDefaultModel(next);
        }
      }
    },
  );

  return (
    <header class="panabot-workspace-toolbar">
      <Button
        aria-label={copy().backToPanaChat}
        class="panabot-back-to-chat"
        size="sm"
        title={copy().backToPanaChat}
        variant="ghost"
        onClick={() => void props.client.request({ type: 'backToPanaChat' }).catch(() => {})}
      >
        <ArrowLeft aria-hidden="true" />
        <span>{copy().backToPanaChat}</span>
      </Button>
      <div class="panabot-toolbar-controls">
        <Show when={props.onToggleGroups}>
          <Button
            aria-pressed={Boolean(props.groupsOpen)}
            class="panabot-toolbar-toggle"
            data-active={props.groupsOpen ? '' : undefined}
            size="sm"
            variant="outline"
            onClick={props.onToggleGroups}
          >
            {copy().groups}
          </Button>
        </Show>
        <Show when={props.onToggleStudio}>
          <Button
            aria-pressed={Boolean(props.studioOpen)}
            class="panabot-toolbar-toggle"
            data-active={props.studioOpen ? '' : undefined}
            size="sm"
            variant="outline"
            onClick={props.onToggleStudio}
          >
            {props.state.locale.startsWith('fa')
              ? 'مرکز کنترل'
              : props.state.locale.startsWith('fr')
                ? 'Centre de contrôle'
                : 'Control Center'}
          </Button>
        </Show>
        <ModelPicker
          disabled={props.agent?.archived || props.switchingWallet || props.client.commandPending()}
          loading={props.state.modelsLoading}
          locale={props.state.locale}
          models={props.state.models}
          selection={selection()}
          wallet={{
            disabled: props.switchingWallet || props.client.commandPending(),
            focusOnMount: props.state.focusWallet && props.client.active(),
            loading: props.state.walletBalancesLoading,
            options: props.state.wallets,
            refresh: () => {
              void props.client.request({ type: 'refreshWalletBalances' }).catch(() => {});
            },
            select: props.selectWallet,
            selected: props.state.wallet,
          }}
          onChange={changeModel}
        />
      </div>
    </header>
  );
}
