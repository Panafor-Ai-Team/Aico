// Adapted from the supplied Arc UI Pro model picker. Arc Pro licensed: https://uiarc.dev/license
import { Check } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

import styles from './model-picker.module.css';
import { motionTokens } from './motion-tokens';
import type { PickerCopy, PickerModel } from './types';

const enter = { duration: motionTokens.duration.standard, ease: motionTokens.ease.enter };
const quick = { duration: motionTokens.duration.fast, ease: motionTokens.ease.enter };

function formatRate(rate: number | undefined, currency: string, locale: string) {
  if (rate === undefined) return '—';
  const maximumFractionDigits =
    rate > 0 && rate < 0.01 ? Math.min(20, Math.ceil(-Math.log10(rate)) + 1) : rate < 1 ? 3 : 2;
  return new Intl.NumberFormat(locale, {
    currency,
    maximumFractionDigits,
    minimumFractionDigits: 2,
    style: 'currency',
  }).format(rate);
}

/** A value crossfades while its slot keeps the same height. */
function Swap({ value, reduced }: { value: string; reduced: boolean }) {
  return (
    <span className={styles.swap}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          animate={{ opacity: 1 }}
          dir="auto"
          exit={{ opacity: 0 }}
          initial={reduced ? false : { opacity: 0 }}
          key={value}
          transition={quick}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function ModelReview({
  change,
  copy,
  effort,
  locale,
  model,
  reduced,
}: {
  change?: { key: number; text: string };
  copy: PickerCopy;
  effort: string;
  locale: string;
  model: PickerModel;
  reduced: boolean;
}) {
  const context = model.context
    ? new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
        model.context,
      ) +
      ' ' +
      copy.tokens
    : '—';
  const facts = [
    [copy.contextWindow, context],
    [
      copy.inputRate,
      model.pricing ? formatRate(model.pricing.input, model.pricing.currency, locale) : '—',
    ],
    [
      copy.outputRate,
      model.pricing ? formatRate(model.pricing.output, model.pricing.currency, locale) : '—',
    ],
    [copy.reasoningEffort, effort],
  ];
  return (
    <section aria-label={copy.selectedModel} className={styles.summary}>
      {model.description && (
        <div className={styles.descriptionSlot}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.p
              animate={{ opacity: 1 }}
              className={styles.description}
              dir="auto"
              exit={{ opacity: 0 }}
              initial={reduced ? false : { opacity: 0 }}
              key={model.id}
              transition={enter}
            >
              {model.description}
            </motion.p>
          </AnimatePresence>
        </div>
      )}
      <dl className={styles.facts}>
        {facts.map(([label, value]) => (
          <div className={styles.fact} key={label}>
            <dt>{label}</dt>
            <dd>
              <Swap reduced={reduced} value={value} />
            </dd>
          </div>
        ))}
      </dl>
      {model.pricing && <p className={styles.note}>{copy.rateNote}</p>}
      <div aria-hidden className={styles.changeSlot}>
        <AnimatePresence initial={false} mode="popLayout">
          {change && (
            <motion.p
              animate={{ opacity: 1, y: 0 }}
              className={styles.change}
              exit={{ opacity: 0 }}
              initial={reduced ? false : { opacity: 0, y: 4 }}
              key={change.key}
              transition={enter}
            >
              <Check aria-hidden strokeWidth={2.2} />
              {change.text}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
