import { Button, IconButton, Input, Textarea, X } from '@openbot/ui';
import { Dialog } from '@openbot/ui/complex';
import { useText } from '@openbot/ui/text';
import type { JSX } from '@solidjs/web';
import { createSignal, type ParentProps, Show } from 'solid-js';

import type { PanabotModel } from '../src/common/panabot/contracts';
import { ModelPicker, type ModelSelection } from './ModelPicker';

export function WorkspaceDialog(props: ParentProps<{ close: () => void; title: string }>) {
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
          <Dialog.Content class="agent-template-dialog panabot-dialog">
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

export function Editor(props: {
  title: string;
  initialName?: string;
  initialInstructions?: string;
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
  onSave: (name: string, instructions: string, selection: ModelSelection) => void;
  footer?: JSX.Element;
}) {
  const [selected, setSelected] = createSignal<ModelSelection>();
  const [form, setForm] = createSignal<HTMLFormElement>();
  const selection = () =>
    selected() ?? props.initialSelection ?? { model: props.models?.[0]?.id ?? '' };
  const canSave = () => !props.models || props.models.some(({ id }) => id === selection().model);

  return (
    <WorkspaceDialog close={props.close} title={props.title}>
      <form
        class="panabot-edit-form"
        ref={setForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy || !canSave()) return;
          const data = new FormData(event.currentTarget);
          const name = String(data.get('name') ?? '').trim();
          if (name) props.onSave(name, String(data.get('instructions') ?? ''), selection());
        }}
      >
        <label>
          {props.nameLabel}
          <Input required maxlength={180} name="name" value={props.initialName ?? ''} />
        </label>
        <Show when={props.models}>
          {(models) => (
            <>
              <label>
                {props.instructionsLabel}
                <Textarea
                  maxlength={32000}
                  name="instructions"
                  rows={5}
                  value={props.initialInstructions ?? ''}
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
            </>
          )}
        </Show>
        <div class="panabot-actions">
          {props.footer}
          <Button type="button" variant="ghost" onClick={props.close}>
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
