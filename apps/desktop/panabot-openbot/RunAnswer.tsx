import { Button, Textarea } from '@openbot/ui';
import { createSignal } from 'solid-js';

import { labelsFor } from './labels';

export function RunAnswer(props: {
  locale: string;
  onAnswer: (answer: string) => Promise<boolean>;
  pending?: boolean;
  question: string;
}) {
  const copy = () => labelsFor(props.locale);
  const [answer, setAnswer] = createSignal('');
  const [sending, setSending] = createSignal(false);
  const pending = () => props.pending || sending();

  return (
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
      <Button disabled={pending() || !answer().trim()} type="submit">
        {copy().answer}
      </Button>
    </form>
  );
}
