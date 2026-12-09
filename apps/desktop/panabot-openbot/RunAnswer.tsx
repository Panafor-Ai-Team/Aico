import { Button, Input, Textarea } from '@openbot/ui';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';

import { labelsFor } from './labels';

interface StructuredFormField {
  label: string;
  name: string;
  options?: string[];
  required?: boolean;
  type: 'checkbox' | 'date' | 'number' | 'select' | 'text' | 'textarea';
}

interface StructuredFormSpec {
  description?: string;
  fields: StructuredFormField[];
  kind?: 'panabot_form';
  title: string;
}

const FORM_PREFIX = 'PANABOT_FORM:';

function parseFormSpec(raw: string): StructuredFormSpec | null {
  const trimmed = raw.trim();
  const prefixed = trimmed.startsWith(FORM_PREFIX);
  const jsonText = prefixed ? trimmed.slice(FORM_PREFIX.length).trim() : trimmed;
  if (!jsonText.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(jsonText) as Partial<StructuredFormSpec>;
    if (
      (prefixed || parsed.kind === 'panabot_form') &&
      typeof parsed.title === 'string' &&
      Array.isArray(parsed.fields) &&
      parsed.fields.length > 0
    ) {
      return parsed as StructuredFormSpec;
    }
  } catch {
    return null;
  }
  return null;
}

export function RunAnswer(props: {
  locale: string;
  onAnswer: (answer: string) => Promise<boolean>;
  onOpenBrowser?: () => void;
  pending?: boolean;
  question: string;
}) {
  const copy = () => labelsFor(props.locale);
  const [answer, setAnswer] = createSignal('');
  const [formValues, setFormValues] = createSignal<Record<string, boolean | string>>({});
  const [sending, setSending] = createSignal(false);
  const pending = () => props.pending || sending();
  const formSpec = createMemo(() => parseFormSpec(props.question));
  const isBrowserHandoff = createMemo(() =>
    /browser handoff|captcha|2fa|sign in|login|مرورگر/iu.test(props.question),
  );
  const openBrowserLabel = () =>
    props.locale.startsWith('fa')
      ? 'باز کردن مرورگر'
      : props.locale.startsWith('fr')
        ? 'Ouvrir le navigateur'
        : 'Open Browser';

  createEffect(
    () => props.question,
    (next, prev) => {
      if (prev === undefined || next === prev) return;
      setAnswer('');
      setFormValues({});
    },
  );

  const setField = (name: string, value: boolean | string) =>
    setFormValues((cur) => ({ ...cur, [name]: value }));

  return (
    <Show
      when={formSpec()}
      fallback={
        <form
          class="panabot-answer"
          onSubmit={async (event) => {
            event.preventDefault();
            const value = answer().trim();
            if (!value || pending()) return;
            setSending(true);
            try {
              if (await props.onAnswer(value)) setAnswer('');
            } finally {
              setSending(false);
            }
          }}
        >
          <label>
            <span dir="auto">{props.question}</span>
            <Textarea
              aria-label={copy().question}
              dir="auto"
              maxlength={32000}
              readonly={pending()}
              value={answer()}
              onValueChange={setAnswer}
            />
          </label>
          <div class="panabot-studio-row">
            <Show when={isBrowserHandoff() && props.onOpenBrowser}>
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => props.onOpenBrowser?.()}
              >
                {openBrowserLabel()}
              </Button>
            </Show>
            <Button disabled={pending() || !answer().trim()} type="submit">
              {copy().answer}
            </Button>
          </div>
        </form>
      }
    >
      {(spec) => (
        <form
          class="panabot-answer panabot-structured-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending()) return;
            const payload = Object.fromEntries(
              spec().fields.map((f) => [
                f.name,
                formValues()[f.name] ??
                  (f.type === 'checkbox'
                    ? false
                    : f.type === 'select'
                      ? (f.options?.[0] ?? '')
                      : ''),
              ]),
            );
            setSending(true);
            try {
              if (await props.onAnswer(JSON.stringify(payload, null, 2))) setFormValues({});
            } finally {
              setSending(false);
            }
          }}
        >
          <strong dir="auto">{spec().title}</strong>
          <Show when={spec().description}>
            <p class="panabot-studio-muted" dir="auto">
              {spec().description}
            </p>
          </Show>
          <For each={spec().fields}>
            {(field) => (
              <label class="panabot-form-field">
                <span dir="auto">
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
                <Show when={field.type === 'select' && field.options?.length}>
                  <select
                    class="panabot-studio-select"
                    required={field.required}
                    value={String(formValues()[field.name] ?? field.options?.[0] ?? '')}
                    onChange={(e) => setField(field.name, e.currentTarget.value)}
                  >
                    <For each={field.options ?? []}>
                      {(opt) => (
                        <option
                          value={opt}
                          selected={
                            opt === String(formValues()[field.name] ?? field.options?.[0] ?? '')
                          }
                        >
                          {opt}
                        </option>
                      )}
                    </For>
                  </select>
                </Show>
                <Show when={field.type === 'checkbox'}>
                  <input
                    checked={Boolean(formValues()[field.name])}
                    type="checkbox"
                    onChange={(e) => setField(field.name, e.currentTarget.checked)}
                  />
                </Show>
                <Show when={field.type === 'textarea'}>
                  <Textarea
                    dir="auto"
                    required={field.required}
                    value={String(formValues()[field.name] ?? '')}
                    onValueChange={(v) => setField(field.name, v)}
                  />
                </Show>
                <Show when={field.type === 'date'}>
                  <Input
                    required={field.required}
                    type="date"
                    value={String(formValues()[field.name] ?? '')}
                    onValueChange={(v) => setField(field.name, v)}
                  />
                </Show>
                <Show when={field.type === 'text' || field.type === 'number'}>
                  <Input
                    dir="auto"
                    required={field.required}
                    type={field.type === 'number' ? 'number' : 'text'}
                    value={String(formValues()[field.name] ?? '')}
                    onValueChange={(v) => setField(field.name, v)}
                  />
                </Show>
              </label>
            )}
          </For>
          <Button disabled={pending()} type="submit">
            {copy().answer}
          </Button>
        </form>
      )}
    </Show>
  );
}
