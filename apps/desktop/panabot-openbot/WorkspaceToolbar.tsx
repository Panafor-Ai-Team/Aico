import { ArrowLeft, Button } from '@openbot/ui';
import { Show } from 'solid-js';

import type { PanabotBot } from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { labelsFor } from './labels';
import { ModelPicker, type ModelSelection } from './ModelPicker';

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
    props.agent ?? props.defaultModel ?? { model: props.state.models[0]?.id ?? '' };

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
