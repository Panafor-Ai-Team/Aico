import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  List,
  SlidersHorizontal,
} from '@openbot/ui';
import { DropdownMenu } from '@openbot/ui/complex';
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';

import type { PanabotModel, PanabotReasoningEffort } from '../src/common/panabot/contracts';
import { labelsFor } from './labels';

export interface ModelSelection {
  model: string;
  reasoningEffort?: PanabotReasoningEffort;
}

const providerNames: Record<string, string> = {
  'anthropic': 'Anthropic',
  'deepseek': 'DeepSeek',
  'google': 'Google',
  'minimax': 'MiniMax',
  'mistralai': 'Mistral AI',
  'moonshotai': 'Moonshot AI',
  'openai': 'OpenAI',
  'qwen': 'Qwen',
  'x-ai': 'xAI',
  'z-ai': 'Z.ai',
};

function providerName(id: string, fallback: string) {
  return (
    providerNames[id] ?? (id ? id[0].toUpperCase() + id.slice(1).replaceAll('-', ' ') : fallback)
  );
}

type Page = 'featured' | 'more' | 'effort';

export function ModelPicker(props: {
  disabled?: boolean;
  loading?: boolean;
  locale: string;
  models: PanabotModel[];
  onChange: (selection: ModelSelection) => void;
  portalMount?: HTMLElement;
  selection: ModelSelection;
}) {
  const copy = () => labelsFor(props.locale);
  const current = createMemo(() => props.models.find(({ id }) => id === props.selection.model));
  const effort = () => {
    const level = props.selection.reasoningEffort;
    return level && current()?.reasoningEfforts?.includes(level) ? level : undefined;
  };
  const featured = () => props.models.slice(0, 4);
  const otherModels = createMemo(() =>
    Object.entries(Object.groupBy(props.models.slice(4), (model) => model.provider)),
  );
  const [page, setPage] = createSignal<Page>('featured');
  let content: HTMLDivElement | undefined;
  let openedWithKeyboard = false;

  const showPage = (next: Page, focusTarget = '[role="menuitemradio"]') => {
    setPage(next);
    queueMicrotask(() => {
      const selected = content?.querySelector<HTMLElement>(focusTarget + '[aria-checked="true"]');
      (selected ?? content?.querySelector<HTMLElement>(focusTarget))?.focus();
    });
  };

  const selectModel = (id: string) => {
    const model = props.models.find((option) => option.id === id);
    if (!model) return;
    const level = effort();
    props.onChange({
      model: model.id,
      reasoningEffort: level && model.reasoningEfforts?.includes(level) ? level : undefined,
    });
  };

  const label = () => {
    if (props.loading && !props.models.length) return copy().loadingModels;
    if (!props.models.length) return copy().noModels;
    return current()?.label ?? copy().chooseModel;
  };
  const effortLabel = () => {
    const level = effort();
    return level ? copy().effortLevels[level] : copy().defaultEffort;
  };
  const menuRow = (model: PanabotModel, describe: boolean) => (
    <DropdownMenu.RadioItem
      closeOnSelect
      class="panabot-model-option"
      textValue={model.label}
      value={model.id}
    >
      <span aria-hidden="true" class="panabot-model-mark" data-provider={model.provider}>
        <Cpu />
      </span>
      <span class="panabot-model-option-text">
        <bdi>{model.label}</bdi>
        <Show when={describe}>
          <span class="panabot-model-description" dir="auto">
            {model.description || providerName(model.provider, copy().otherProviders)}
          </span>
        </Show>
      </span>
      <Show when={model.id === props.selection.model}>
        <Check aria-hidden="true" class="panabot-model-check" />
      </Show>
    </DropdownMenu.RadioItem>
  );

  return (
    <DropdownMenu.Root
      gutter={6}
      modal={false}
      placement="bottom-start"
      onOpenChange={(open) => {
        if (open) setPage('featured');
        else openedWithKeyboard = false;
      }}
    >
      <DropdownMenu.Trigger
        class="panabot-model-trigger"
        disabled={props.disabled || !props.models.length}
        type="button"
        aria-label={[
          copy().model,
          label(),
          current()?.reasoningEfforts?.length ? effortLabel() : '',
        ]
          .filter(Boolean)
          .join(', ')}
        onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) openedWithKeyboard = true;
        }}
      >
        <Cpu aria-hidden="true" class="panabot-model-trigger-icon" />
        <bdi class="panabot-model-current">{label()}</bdi>
        <Show when={current()?.reasoningEfforts?.length}>
          <span class="panabot-model-trigger-effort">{effortLabel()}</span>
        </Show>
        <ChevronDown aria-hidden="true" class="panabot-model-chevron" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal mount={props.portalMount}>
        <DropdownMenu.Content
          aria-label={copy().model}
          class="panabot-model-menu"
          ref={(element) => {
            content = element;
          }}
          onFocusIn={() => {
            if (!openedWithKeyboard) return;
            openedWithKeyboard = false;
            queueMicrotask(() =>
              content?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(),
            );
          }}
          onKeyDown={(event) => {
            const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
            const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
            const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
            const target =
              event.target instanceof HTMLElement ? event.target.dataset.modelPage : undefined;
            if (event.key === forward && (target === 'more' || target === 'effort')) {
              event.preventDefault();
              showPage(target);
            } else if (event.key === backward && page() !== 'featured') {
              event.preventDefault();
              showPage('featured', `[data-model-page="${page()}"]`);
            }
          }}
        >
          <Show when={page() !== 'featured'}>
            <DropdownMenu.Item
              class="panabot-model-action"
              closeOnSelect={false}
              onSelect={() => showPage('featured', `[data-model-page="${page()}"]`)}
            >
              <ArrowLeft aria-hidden="true" class="panabot-model-direction" />
              <span>{copy().backToModels}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
          </Show>
          <Switch>
            <Match when={page() === 'featured'}>
              <div aria-hidden="true" class="panabot-model-group-title">
                {copy().featuredModels}
              </div>
              <DropdownMenu.RadioGroup value={props.selection.model} onChange={selectModel}>
                <For each={featured()}>{(model) => menuRow(model, true)}</For>
              </DropdownMenu.RadioGroup>
              <Show when={current()?.reasoningEfforts?.length || otherModels().length}>
                <DropdownMenu.Separator />
              </Show>
              <Show when={current()?.reasoningEfforts?.length}>
                <DropdownMenu.Item
                  class="panabot-model-action"
                  closeOnSelect={false}
                  data-model-page="effort"
                  onSelect={() => showPage('effort')}
                >
                  <SlidersHorizontal aria-hidden="true" />
                  <span>{copy().reasoningEffort}</span>
                  <span class="panabot-model-action-value">{effortLabel()}</span>
                  <ChevronRight aria-hidden="true" class="panabot-model-direction" />
                </DropdownMenu.Item>
              </Show>
              <Show when={otherModels().length}>
                <DropdownMenu.Item
                  class="panabot-model-action"
                  closeOnSelect={false}
                  data-model-page="more"
                  onSelect={() => showPage('more')}
                >
                  <List aria-hidden="true" />
                  <span>{copy().moreModels}</span>
                  <ChevronRight aria-hidden="true" class="panabot-model-direction" />
                </DropdownMenu.Item>
              </Show>
            </Match>
            <Match when={page() === 'more'}>
              <DropdownMenu.RadioGroup value={props.selection.model} onChange={selectModel}>
                <For each={otherModels()}>
                  {([provider, models]) => (
                    <div aria-label={providerName(provider, copy().otherProviders)} role="group">
                      <div aria-hidden="true" class="panabot-model-group-title">
                        {providerName(provider, copy().otherProviders)}
                      </div>
                      <For each={models}>{(model) => menuRow(model, false)}</For>
                    </div>
                  )}
                </For>
              </DropdownMenu.RadioGroup>
            </Match>
            <Match when={page() === 'effort'}>
              <div aria-hidden="true" class="panabot-model-group-title">
                {copy().reasoningEffort}
              </div>
              <DropdownMenu.RadioGroup
                value={effort() ?? ''}
                onChange={(value) => {
                  const model = current();
                  if (!model) return;
                  props.onChange({
                    model: model.id,
                    reasoningEffort: model.reasoningEfforts?.find((level) => level === value),
                  });
                }}
              >
                <For each={['', ...(current()?.reasoningEfforts ?? [])] as const}>
                  {(level) => (
                    <DropdownMenu.RadioItem
                      closeOnSelect
                      class="panabot-model-action"
                      value={level}
                    >
                      <span>{level ? copy().effortLevels[level] : copy().defaultEffort}</span>
                      <Show when={level === (effort() ?? '')}>
                        <Check aria-hidden="true" class="panabot-model-check" />
                      </Show>
                    </DropdownMenu.RadioItem>
                  )}
                </For>
              </DropdownMenu.RadioGroup>
            </Match>
          </Switch>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
