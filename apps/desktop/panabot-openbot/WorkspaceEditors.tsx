import { Button, IconButton, Input, Textarea, X } from '@openbot/ui';
import { Dialog } from '@openbot/ui/complex';
import { useText } from '@openbot/ui/text';
import type { JSX } from '@solidjs/web';
import { createSignal, For, type ParentProps, Show } from 'solid-js';

import type { PanabotBot, PanabotModel, PanabotPortrait } from '../src/common/panabot/contracts';
import { ModelPicker, type ModelSelection } from './ModelPicker';
import { PortraitEditor } from './PortraitEditor';

export function WorkspaceDialog(
  props: ParentProps<{ close: () => void; profileEditor?: boolean; title: string }>,
) {
  const { t } = useText();
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="agent-template-backdrop">
          <Dialog.Content
            class={`agent-template-dialog panabot-dialog${props.profileEditor ? ' panabot-profile-dialog' : ''}`}
          >
            <div class="panabot-dialog-heading">
              <Dialog.Title>{props.title}</Dialog.Title>
              <IconButton label={t('common.close')} variant="ghost" onClick={props.close}>
                <X aria-hidden="true" />
              </IconButton>
            </div>
            {props.children}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export interface EditorSubmission {
  fallbackModel?: string | null;
  instructions: string;
  name: string;
  portrait?: PanabotPortrait | null;
  selection: ModelSelection;
  target?: PanabotBot;
}

const DEFAULT_FALLBACK_MODEL_ID = 'deepseek-v4-pro';

function resolveDefaultFallbackModel(models?: readonly PanabotModel[]): string {
  const match = models?.find(
    (m) =>
      m.id.toLowerCase() === DEFAULT_FALLBACK_MODEL_ID ||
      m.id.toLowerCase().endsWith('/' + DEFAULT_FALLBACK_MODEL_ID) ||
      /deepseek[\s-]*v4[\s-]*pro/iu.test(m.label || ''),
  );
  return match?.id ?? DEFAULT_FALLBACK_MODEL_ID;
}

export function Editor(props: {
  title: string;
  initialProfile?: PanabotBot;
  initialSelection?: ModelSelection;
  locale: string;
  models?: PanabotModel[];
  modelsLoading: boolean;
  nameLabel: string;
  instructionsLabel: string;
  modelLabel: string;
  saveLabel: string;
  cancelLabel: string;
  busy: boolean;
  close: () => void;
  onSave: (submission: EditorSubmission) => void;
  footer?: JSX.Element;
}) {
  const [selected, setSelected] = createSignal<ModelSelection>();
  const [form, setForm] = createSignal<HTMLFormElement>();
  // Lock the revision displayed by the editor until it is closed.
  const profile = props.initialProfile;
  const [portrait, setPortrait] = createSignal<PanabotPortrait | null>(profile?.portrait ?? null);
  const defaultFallbackId = () => resolveDefaultFallbackModel(props.models);
  const initialFallback = () =>
    profile && profile.fallbackModel === null
      ? ''
      : (profile?.fallbackModel ?? defaultFallbackId());
  const selection = () =>
    selected() ?? profile ?? props.initialSelection ?? { model: props.models?.[0]?.id ?? '' };
  const canSave = () =>
    !props.models ||
    selection().model === profile?.model ||
    props.models.some(({ id }) => id === selection().model);
  const close = () => {
    if (!props.busy) props.close();
  };

  return (
    <WorkspaceDialog close={close} profileEditor={!!profile} title={props.title}>
      <form
        class="panabot-edit-form"
        ref={setForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy || !canSave()) return;
          const data = new FormData(event.currentTarget);
          const name = String(data.get('name') ?? '').trim();
          const fallbackModel = String(data.get('fallbackModel') ?? '').trim() || null;
          if (name)
            props.onSave({
              fallbackModel,
              instructions: String(data.get('instructions') ?? ''),
              name,
              portrait: props.models ? portrait() : undefined,
              selection: selection(),
              target: profile,
            });
        }}
      >
        <div class="panabot-edit-fields">
          <label>
            {props.nameLabel}
            <Input required maxlength={180} name="name" value={profile?.name ?? ''} />
          </label>
          <Show when={props.models}>
            <PortraitEditor
              busy={props.busy}
              locale={props.locale}
              mount={form()}
              portrait={portrait()}
              seed={profile?.id ?? 'new-agent'}
              onChange={setPortrait}
            />
          </Show>
          <Show when={props.models}>
            {(models) => (
              <>
                <label>
                  {props.instructionsLabel}
                  <Textarea
                    maxlength={32000}
                    name="instructions"
                    rows={5}
                    value={profile?.instructions ?? ''}
                  />
                </label>
                <div class="panabot-edit-model">
                  <span aria-hidden="true">{props.modelLabel}</span>
                  <ModelPicker
                    showSummary
                    disabled={props.busy}
                    loading={props.modelsLoading}
                    locale={props.locale}
                    models={models()}
                    portalMount={form()}
                    selection={selection()}
                    onChange={setSelected}
                  />
                </div>
                <label>
                  {props.locale.startsWith('fa')
                    ? 'مدل پشتیبان (Failover)'
                    : props.locale.startsWith('fr')
                      ? 'Modèle de secours'
                      : 'Fallback Model'}
                  <select
                    class="panabot-studio-select"
                    disabled={props.busy}
                    name="fallbackModel"
                    value={initialFallback()}
                  >
                    <option selected={!initialFallback()} value="">
                      {props.locale.startsWith('fa')
                        ? '— بدون مدل پشتیبان —'
                        : props.locale.startsWith('fr')
                          ? '— Aucun —'
                          : '— None —'}
                    </option>
                    <Show when={!models().some((m) => m.id === defaultFallbackId())}>
                      <option
                        selected={initialFallback() === defaultFallbackId()}
                        value={defaultFallbackId()}
                      >
                        DeepSeek V4 Pro
                      </option>
                    </Show>
                    <For each={models()}>
                      {(m) => (
                        <option selected={m.id === initialFallback()} value={m.id}>
                          {m.label || m.id}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
              </>
            )}
          </Show>
        </div>
        <div class="panabot-actions">
          {props.footer}
          <Button disabled={props.busy} type="button" variant="ghost" onClick={close}>
            {props.cancelLabel}
          </Button>
          <Button disabled={props.busy || !canSave()} type="submit">
            {props.saveLabel}
          </Button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
