// Adapted from the supplied Arc UI Pro model picker. Arc Pro licensed: https://uiarc.dev/license
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Gauge, Layers } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type FocusEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Mark, markName } from './marks';
import styles from './model-picker.module.css';
import { ModelReview } from './model-review';
import { motionTokens } from './motion-tokens';
import type { Effort, PickerCopy, PickerModel, PickerProvider, PickerSelection } from './types';
import { WalletPicker, type WalletSelection } from './wallet-picker';

const cn = (...classes: string[]) => classes.join(' ');

/** Submenus sit just outside the menu edge, first row level with the row that opened them. */
const SUB_SIDE = 8;
const SUB_ALIGN = -7;
type Page = 'main' | 'effort' | 'more';

export interface ModelPickerProps {
  copy: PickerCopy;
  direction: 'ltr' | 'rtl';
  disabled?: boolean;
  locale: string;
  models: PickerModel[];
  onChange: (selection: PickerSelection) => void;
  placeholder: string;
  portalContainer?: HTMLElement;
  providers: PickerProvider[];
  selection: PickerSelection;
  showSummary?: boolean;
  wallet?: WalletSelection;
}

const PHONE_QUERY = '(max-width: 639px)';
function useIsPhone(): boolean {
  const [phone, setPhone] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

const stagger = (index: number) => ({ '--i': index }) as CSSProperties;
const enter = { duration: motionTokens.duration.standard, ease: motionTokens.ease.enter };
const quick = { duration: motionTokens.duration.fast, ease: motionTokens.ease.enter };

/* ------------------------------------------------------------------ */
/* Highlight: one element per surface, following focus                  */
/* ------------------------------------------------------------------ */

interface HighlightRect {
  glide: boolean;
  height: number;
  top: number;
}

function focusChecked(root: HTMLElement) {
  const checked = root.querySelector<HTMLElement>('[role="menuitemradio"][data-state="checked"]');
  (checked ?? root).focus({ preventScroll: true });
}

function useHighlight(reduced: boolean) {
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef(false);
  const clearTimer = useRef(0);
  const [rect, setRect] = useState<HighlightRect | null>(null);

  useEffect(() => () => window.clearTimeout(clearTimer.current), []);

  const clear = (delay: number) => {
    window.clearTimeout(clearTimer.current);
    clearTimer.current = window.setTimeout(() => setRect(null), delay);
  };

  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const root = event.currentTarget;
    if (!root.contains(event.target as Node)) return;
    const item =
      event.target instanceof HTMLElement
        ? event.target.closest<HTMLElement>('[role="menuitemradio"], [role="menuitem"]')
        : null;
    window.clearTimeout(clearTimer.current);
    if (!item) {
      clear(pointer.current ? 70 : 0);
      return;
    }
    const list = item.closest<HTMLElement>('[data-list]');
    if (!list) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const top = itemRect.top - listRect.top + list.scrollTop;
    const glide = pointer.current;
    setRect((prev) => ({ top, height: itemRect.height, glide: glide && prev !== null }));
  };

  const onBlur = (event: FocusEvent<HTMLElement>) => {
    const root = event.currentTarget;
    if (!root.contains(event.target as Node)) return;
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    // Moving into this menu's own submenu keeps the row lit.
    if (next instanceof Element) {
      const sub = next.closest("[role='menu']");
      const labelId = sub?.getAttribute('aria-labelledby');
      if (labelId && root.contains(document.getElementById(labelId))) return;
    }
    clear(pointer.current ? 70 : 0);
  };

  const handlers = {
    onFocus,
    onBlur,
    onPointerMoveCapture: () => {
      pointer.current = true;
    },
    onKeyDownCapture: () => {
      pointer.current = false;
    },
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault();
      setRect(null);
      const root = listRef.current?.closest<HTMLElement>("[role='menu']");
      if (!root) return;
      // Opened with the pointer: nothing is lit. Opened with the keyboard: the current choice is lit.
      if (pointer.current) root.focus({ preventScroll: true });
      else focusChecked(root);
    },
  };

  const element = (
    <motion.span
      aria-hidden
      animate={{ y: rect?.top ?? 0, height: rect?.height ?? 0, opacity: rect ? 1 : 0 }}
      className={styles.highlight}
      initial={false}
      transition={
        rect?.glide && !reduced
          ? { ...motionTokens.spring.snappy, opacity: { duration: motionTokens.duration.instant } }
          : { duration: 0 }
      }
    />
  );

  const markPointer = () => {
    pointer.current = true;
  };
  const markKeyboard = () => {
    pointer.current = false;
  };

  /** The scrollable list of one surface with its highlight. */
  const surface = (children: ReactNode) => (
    <div className={styles.list} data-list="" ref={listRef}>
      {element}
      {children}
    </div>
  );

  return { listRef, handlers, surface, markPointer, markKeyboard };
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function TriggerMark({ mark, reduced }: { mark: string; reduced: boolean }) {
  return (
    <span aria-hidden className={styles.triggerMark}>
      <AnimatePresence initial={false}>
        <motion.span
          animate={{ opacity: 1, scale: 1 }}
          className={styles.triggerMarkLayer}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
          initial={reduced ? false : { opacity: 0, scale: 0.6 }}
          key={mark}
          transition={quick}
        >
          <Mark name={mark} />
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** The pill's label: a hidden measure sets the width, the visible layer crossfades on change. */
function TriggerText({
  alignMixedText,
  compact,
  id,
  name,
  label,
  reduced,
}: {
  alignMixedText: boolean;
  compact: boolean;
  id: string;
  name: string;
  label?: string;
  reduced: boolean;
}) {
  const measure = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number | 'auto'>('auto');
  useLayoutEffect(() => {
    const node = measure.current;
    if (!node) return;
    const canvas =
      alignMixedText && label ? document.createElement('canvas').getContext('2d') : null;
    const nameNode = node.querySelector('[data-model-name]:dir(ltr)');
    const effortNode = node.querySelector('[data-model-effort]');
    const center = (context: CanvasRenderingContext2D, text: Element) => {
      const style = getComputedStyle(text);
      context.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ');
      context.direction = style.direction === 'rtl' ? 'rtl' : 'ltr';
      const { actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(
        text.textContent ?? '',
      );
      return (actualBoundingBoxDescent - actualBoundingBoxAscent) / 2;
    };
    const opticalOffset = '--panabot-picker-model-offset';
    const style = node.parentElement?.style;
    const update = () => {
      setWidth(Math.ceil(node.getBoundingClientRect().width));
      if (canvas && nameNode && effortNode && getComputedStyle(effortNode).display !== 'none') {
        const offset = (center(canvas, effortNode) - center(canvas, nameNode)) / 2;
        style?.setProperty(opticalOffset, `${offset}px`);
      } else {
        style?.removeProperty(opticalOffset);
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    if (canvas) document.fonts.addEventListener('loadingdone', update);
    return () => {
      observer.disconnect();
      if (canvas) document.fonts.removeEventListener('loadingdone', update);
      style?.removeProperty(opticalOffset);
    };
  }, [alignMixedText, compact, label, name]);
  const content = (
    <>
      <bdi className={styles.triggerName} data-model-name="" dir="auto">
        {name}
      </bdi>
      {label && (
        <span className={styles.triggerEffort} data-model-effort="">
          {label}
        </span>
      )}
    </>
  );
  // Agent forms can use the entire field. Only the compact toolbar needs a measured width.
  if (!compact) return <span className={styles.field}>{content}</span>;

  return (
    <motion.span
      animate={{ width }}
      className={styles.triggerText}
      initial={false}
      transition={reduced ? { duration: 0 } : { ...motionTokens.spring.morph }}
    >
      <span aria-hidden className={styles.triggerMeasure} ref={measure}>
        <span className={styles.triggerInner}>{content}</span>
      </span>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          animate={{ opacity: 1, y: 0 }}
          className={styles.triggerInner}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
          initial={reduced ? false : { opacity: 0, y: 6 }}
          key={`${id}|${label ?? ''}`}
          transition={enter}
        >
          {content}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  );
}

/** Springs the menu height to the page it shows; the content mounts only while open. */
function AutoHeight({ children, reduced }: { children: ReactNode; reduced: boolean }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');
  useLayoutEffect(() => {
    const node = inner.current;
    if (!node) return;
    const update = () => setHeight(node.offsetHeight);
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, []);
  return (
    <motion.div
      animate={{ height }}
      className={styles.autoHeight}
      initial={false}
      transition={reduced ? { duration: 0 } : { ...motionTokens.spring.smooth }}
    >
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

function CheckMark() {
  return (
    <DropdownMenu.ItemIndicator className={styles.check}>
      <Check aria-hidden strokeWidth={2} />
    </DropdownMenu.ItemIndicator>
  );
}

function FeaturedItem({
  model,
  mark,
  index,
  onSelect,
}: {
  model: PickerModel;
  mark: string;
  index: number;
  onSelect: () => void;
}) {
  return (
    <DropdownMenu.RadioItem
      className={styles.item}
      style={stagger(index)}
      textValue={model.name}
      title={model.name}
      value={model.id}
      onSelect={onSelect}
    >
      <Mark aria-hidden className={styles.itemMark} name={mark} />
      <span className={styles.itemText}>
        <span className={styles.itemName}>
          <bdi>{model.name}</bdi>
          {model.tag && <span className={styles.tag}>{model.tag}</span>}
        </span>
        <span className={styles.itemBlurb} dir="auto">
          {model.blurb}
        </span>
      </span>
      <CheckMark />
    </DropdownMenu.RadioItem>
  );
}

function EffortItem({
  value,
  label,
  blurb,
  index,
  onSelect,
}: {
  value: string;
  label: string;
  blurb?: string;
  index: number;
  onSelect: () => void;
}) {
  return (
    <DropdownMenu.RadioItem
      className={cn(styles.item, styles.effortItem)}
      style={stagger(index)}
      textValue={label}
      value={value}
      onSelect={onSelect}
    >
      <span className={styles.itemText}>
        <span className={styles.itemName}>
          <span>{label}</span>
        </span>
        {blurb && <span className={styles.itemBlurb}>{blurb}</span>}
      </span>
      <CheckMark />
    </DropdownMenu.RadioItem>
  );
}

function CompactItem({
  model,
  mark,
  index,
  onSelect,
}: {
  model: PickerModel;
  mark: string;
  index: number;
  onSelect: () => void;
}) {
  return (
    <DropdownMenu.RadioItem
      className={cn(styles.item, styles.compact)}
      style={stagger(index)}
      textValue={model.name}
      title={model.name}
      value={model.id}
      onSelect={onSelect}
    >
      <Mark aria-hidden className={cn(styles.itemMark, styles.compactMark)} name={mark} />
      <span className={styles.itemText}>
        <span className={styles.itemName}>
          <bdi>{model.name}</bdi>
          {model.tag && <span className={styles.tag}>{model.tag}</span>}
        </span>
      </span>
      <CheckMark />
    </DropdownMenu.RadioItem>
  );
}

/* ------------------------------------------------------------------ */
/* The picker                                                          */
/* ------------------------------------------------------------------ */

export function ModelPicker({
  copy,
  direction: layoutDirection,
  disabled,
  locale,
  models,
  onChange,
  placeholder,
  portalContainer,
  providers,
  selection,
  showSummary,
  wallet,
}: ModelPickerProps) {
  const reduced = useReducedMotion() ?? false;
  const phone = useIsPhone();
  const byId = useMemo(() => new Map(models.map((model) => [model.id, model])), [models]);
  const providerById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider])),
    [providers],
  );
  const featuredModels = models.slice(0, 4);
  const groups = useMemo(() => {
    const moreModels = models.slice(4);
    return providers.flatMap((provider) => {
      const members = moreModels.filter((model) => model.provider === provider.id);
      return members.length > 0 ? [{ id: provider.id, name: provider.name, models: members }] : [];
    });
  }, [models, providers]);

  const model = byId.get(selection.model);
  const levels = model?.effort ?? [];
  const requested = selection.reasoningEffort;
  const effort = requested && levels.includes(requested) ? requested : undefined;
  const [isOpen, setIsOpen] = useState(false);
  const [page, setPage] = useState<Page>('main');
  const pageChanged = useRef(false);
  const returnTo = useRef<Exclude<Page, 'main'>>(undefined);
  const [mod, setMod] = useState<'pointer' | 'keyboard'>('keyboard');
  const [change, setChange] = useState<{ key: number; text: string }>();
  // The RTL conversation picker sits against the left edge. Use the same
  // in-panel navigation in RTL forms so the chevron and arrow keys stay consistent.
  const inlineSubmenus = phone || layoutDirection === 'rtl' || page !== 'main';
  const effortLabel = effort ? copy.effortLevels[effort] : copy.defaultEffort;
  const pillLabel = [
    copy.model,
    model?.name ?? placeholder,
    levels.length ? effortLabel : undefined,
  ]
    .filter(Boolean)
    .join(', ');

  const main = useHighlight(reduced);
  const effortSurface = useHighlight(reduced);
  const moreSurface = useHighlight(reduced);
  const surfaces = [main, effortSurface, moreSurface];

  const selectModel = (next: PickerModel) => {
    if (next.id === model?.id) return;
    onChange({
      model: next.id,
      reasoningEffort: effort && next.effort?.includes(effort) ? effort : undefined,
    });
    if (showSummary) setChange({ key: Date.now(), text: copy.modelChanged(model?.name) });
  };

  const selectEffort = (level?: Effort) => {
    if (!model || level === effort) return;
    onChange({ model: model.id, reasoningEffort: level });
    if (showSummary) {
      const label = level ? copy.effortLevels[level] : copy.defaultEffort;
      setChange({ key: Date.now(), text: copy.effortChanged(label) });
    }
  };

  const changeOpen = (open: boolean) => {
    setIsOpen(open);
    if (!open) {
      pageChanged.current = false;
      returnTo.current = undefined;
      setPage('main');
    }
  };

  const go = (next: Page) => {
    if (next !== 'main') returnTo.current = next;
    pageChanged.current = true;
    setPage(next);
  };

  // Focus a rendered row after the previous page has left Radix's collection.
  useLayoutEffect(() => {
    if (!pageChanged.current) return;
    pageChanged.current = false;
    const root = main.listRef.current?.closest<HTMLElement>("[role='menu']");
    if (!root) return;
    const frame = requestAnimationFrame(() => {
      const previous =
        page === 'main' && returnTo.current
          ? root.querySelector<HTMLElement>(`[data-picker-page="${returnTo.current}"]`)
          : null;
      const checked = root.querySelector<HTMLElement>(
        '[role="menuitemradio"][data-state="checked"]',
      );
      const first = root.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]');
      (previous ?? checked ?? first)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [page, main.listRef]);

  useEffect(() => {
    if (disabled || !models.length) changeOpen(false);
  }, [disabled, models.length]);

  const hasEffort = levels.length > 0;
  const effortItems = (
    <DropdownMenu.RadioGroup value={effort ?? ''}>
      <EffortItem index={0} label={copy.defaultEffort} value="" onSelect={() => selectEffort()} />
      {levels.map((level, index) => (
        <EffortItem
          blurb={copy.effortDescriptions[level]}
          index={index + 1}
          key={level}
          label={copy.effortLevels[level]}
          value={level}
          onSelect={() => selectEffort(level)}
        />
      ))}
    </DropdownMenu.RadioGroup>
  );

  const moreItems = (
    <DropdownMenu.RadioGroup value={selection.model}>
      {groups.map((group, g) => (
        <div aria-label={group.name} className={styles.group} key={group.id} role="group">
          <div className={styles.groupLabel}>{group.name}</div>
          {group.models.map((m, i) => (
            <CompactItem
              index={Math.min(g + i, 4)}
              key={m.id}
              mark={markName(m, providerById.get(m.provider))}
              model={m}
              onSelect={() => selectModel(m)}
            />
          ))}
        </div>
      ))}
    </DropdownMenu.RadioGroup>
  );

  const openPage = (event: { preventDefault: () => void }, next: Page) => {
    event.preventDefault();
    go(next);
  };

  const effortRow =
    hasEffort &&
    (inlineSubmenus ? (
      <DropdownMenu.Item
        className={styles.row}
        data-picker-page="effort"
        style={stagger(4)}
        onSelect={(event) => openPage(event, 'effort')}
      >
        <Gauge aria-hidden className={styles.rowIcon} />
        <span className={styles.rowLabel}>{copy.reasoningEffort}</span>
        <span className={styles.rowValue}>{effortLabel}</span>
        <ChevronRight aria-hidden className={styles.rowChevron} />
      </DropdownMenu.Item>
    ) : (
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger
          className={styles.row}
          data-picker-page="effort"
          style={stagger(4)}
        >
          <Gauge aria-hidden className={styles.rowIcon} />
          <span className={styles.rowLabel}>{copy.reasoningEffort}</span>
          <span className={styles.rowValue}>{effortLabel}</span>
          <ChevronRight aria-hidden className={styles.rowChevron} />
        </DropdownMenu.SubTrigger>
        <DropdownMenu.Portal container={portalContainer}>
          <DropdownMenu.SubContent
            alignOffset={SUB_ALIGN}
            aria-label={copy.reasoningEffort}
            className={cn(styles.menu, styles.effortMenu, 'panabot-model-menu')}
            collisionPadding={12}
            data-panabot-model-menu="effort"
            sideOffset={SUB_SIDE}
            {...effortSurface.handlers}
          >
            {effortSurface.surface(effortItems)}
          </DropdownMenu.SubContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Sub>
    ));

  const moreRow =
    groups.length > 0 &&
    (inlineSubmenus ? (
      <DropdownMenu.Item
        className={styles.row}
        data-picker-page="more"
        style={stagger(4)}
        onSelect={(event) => openPage(event, 'more')}
      >
        <Layers aria-hidden className={styles.rowIcon} />
        <span className={styles.rowLabel}>{copy.moreModels}</span>
        <ChevronRight aria-hidden className={styles.rowChevron} />
      </DropdownMenu.Item>
    ) : (
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger className={styles.row} data-picker-page="more" style={stagger(4)}>
          <Layers aria-hidden className={styles.rowIcon} />
          <span className={styles.rowLabel}>{copy.moreModels}</span>
          <ChevronRight aria-hidden className={styles.rowChevron} />
        </DropdownMenu.SubTrigger>
        <DropdownMenu.Portal container={portalContainer}>
          <DropdownMenu.SubContent
            alignOffset={SUB_ALIGN}
            aria-label={copy.moreModels}
            className={cn(styles.menu, styles.moreMenu, 'panabot-model-menu')}
            collisionPadding={12}
            data-panabot-model-menu="more"
            sideOffset={SUB_SIDE}
            {...moreSurface.handlers}
          >
            {moreSurface.surface(moreItems)}
          </DropdownMenu.SubContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Sub>
    ));

  const backRow = () => (
    <>
      <DropdownMenu.Item className={styles.row} onSelect={(event) => openPage(event, 'main')}>
        <ChevronLeft aria-hidden className={styles.rowIcon} />
        <span className={styles.rowLabel}>{copy.backToModels}</span>
      </DropdownMenu.Item>
      <DropdownMenu.Separator className={styles.separator} />
    </>
  );

  const hasRows = Boolean(effortRow) || Boolean(moreRow);
  const pageContent =
    page === 'effort' && hasEffort ? (
      <>
        {backRow()}
        {effortItems}
      </>
    ) : page === 'more' && groups.length > 0 ? (
      <>
        {backRow()}
        {moreItems}
      </>
    ) : (
      <>
        <DropdownMenu.RadioGroup value={selection.model}>
          {featuredModels.map((m, index) => (
            <FeaturedItem
              index={index}
              key={m.id}
              mark={markName(m, providerById.get(m.provider))}
              model={m}
              onSelect={() => selectModel(m)}
            />
          ))}
        </DropdownMenu.RadioGroup>
        {hasRows && <DropdownMenu.Separator className={styles.separator} />}
        {effortRow}
        {moreRow}
      </>
    );

  const slideDirection = (page === 'main' ? -1 : 1) * (layoutDirection === 'rtl' ? -1 : 1);
  const markAll = (how: 'pointer' | 'keyboard') => {
    for (const surface of surfaces)
      (how === 'pointer' ? surface.markPointer : surface.markKeyboard)();
  };

  return (
    <div className={styles.root}>
      <div className={styles.stage}>
        <div className={wallet ? styles.split : styles.single}>
          <DropdownMenu.Root
            dir={layoutDirection}
            modal={!wallet}
            open={isOpen}
            onOpenChange={changeOpen}
          >
            <DropdownMenu.Trigger
              asChild
              disabled={disabled || !models.length}
              onKeyDown={() => {
                markAll('keyboard');
                setMod('keyboard');
              }}
              onPointerDown={() => {
                markAll('pointer');
                setMod('pointer');
              }}
            >
              <button
                aria-label={pillLabel}
                className={cn(styles.trigger, 'panabot-model-trigger')}
                data-mod={mod}
                title={model?.name}
                type="button"
              >
                <TriggerMark
                  mark={markName(model ?? {}, providerById.get(model?.provider ?? ''))}
                  reduced={reduced}
                />
                <TriggerText
                  alignMixedText={!!wallet && layoutDirection === 'rtl'}
                  compact={!!wallet}
                  id={model?.id ?? ''}
                  label={hasEffort ? effortLabel : undefined}
                  name={model?.name ?? placeholder}
                  reduced={reduced}
                />
                <ChevronDown aria-hidden className={styles.chevron} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal container={portalContainer}>
              <DropdownMenu.Content
                align="center"
                aria-label={copy.model}
                className={cn(styles.menu, 'panabot-model-menu')}
                collisionPadding={12}
                data-panabot-model-menu="main"
                sideOffset={8}
                onKeyDown={(event) => {
                  if (!inlineSubmenus) return;
                  const back = layoutDirection === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
                  const forward = layoutDirection === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
                  const next =
                    event.target instanceof HTMLElement
                      ? event.target.dataset.pickerPage
                      : undefined;
                  if (page !== 'main' && event.key === back) {
                    event.preventDefault();
                    event.stopPropagation();
                    go('main');
                  } else if (
                    page === 'main' &&
                    event.key === forward &&
                    (next === 'effort' || next === 'more')
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    go(next);
                  }
                }}
                {...main.handlers}
              >
                <AutoHeight reduced={reduced}>
                  {main.surface(
                    <motion.div
                      animate={{ opacity: 1, x: 0 }}
                      initial={reduced ? false : { opacity: 0, x: slideDirection * 8 }}
                      key={page}
                      transition={enter}
                    >
                      {pageContent}
                    </motion.div>,
                  )}
                </AutoHeight>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          {wallet && <WalletPicker copy={copy} direction={layoutDirection} {...wallet} />}
        </div>

        {showSummary && model && (
          <ModelReview
            change={change}
            copy={copy}
            effort={hasEffort ? effortLabel : '—'}
            locale={locale}
            model={model}
            reduced={reduced}
          />
        )}
        <span className={styles.srOnly} role="status">
          {model ? pillLabel : ''}
        </span>
      </div>
    </div>
  );
}
