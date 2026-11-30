import { Button, IconButton, Input, Textarea, X } from '@openbot/ui';
import { Dialog } from '@openbot/ui/complex';
import { useText } from '@openbot/ui/text';
import type { JSX } from '@solidjs/web';
import { For, type ParentProps, Show } from 'solid-js';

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
  initialModel?: string;
  models?: { id: string; label: string }[];
  nameLabel: string;
  instructionsLabel: string;
  modelLabel: string;
  saveLabel: string;
  cancelLabel: string;
  busy: boolean;
  close: () => void;
  onSave: (name: string, instructions: string, model: string) => void;
  footer?: JSX.Element;
}) {
  return (
    <WorkspaceDialog close={props.close} title={props.title}>
      <form
        class="panabot-edit-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy) return;
          const data = new FormData(event.currentTarget);
          const name = String(data.get('name') ?? '').trim();
          if (name)
            props.onSave(
              name,
              String(data.get('instructions') ?? ''),
              String(data.get('model') ?? ''),
            );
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
              <label>
                {props.modelLabel}
                <select required class="ui-select-trigger" name="model" value={props.initialModel}>
                  <For each={models()}>
                    {(model) => (
                      <option selected={model.id === props.initialModel} value={model.id}>
                        {model.label}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </>
          )}
        </Show>
        <div class="panabot-actions">
          {props.footer}
          <Button type="button" variant="ghost" onClick={props.close}>
            {props.cancelLabel}
          </Button>
          <Button disabled={props.busy} type="submit">
            {props.saveLabel}
          </Button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
