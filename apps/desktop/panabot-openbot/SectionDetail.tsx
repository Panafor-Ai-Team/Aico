import { Button, ChevronLeft } from '@openbot/ui';
import { onCleanup } from 'solid-js';

export function SectionBack(props: { label: string; close: () => void; disabled?: boolean }) {
  return (
    <Button
      data-panabot-back=""
      disabled={props.disabled}
      size="sm"
      type="button"
      variant="ghost"
      onClick={props.close}
    >
      <ChevronLeft aria-hidden="true" />
      {props.label}
    </Button>
  );
}

/** Return to the same row, including when its reactive list replaced the DOM element. */
export function createSectionFocus() {
  let section: HTMLElement | undefined;
  let previous: HTMLElement | undefined;
  let fallback: (() => HTMLElement | null | undefined) | undefined;
  let frame: number | undefined;
  function nextFrame(focus: () => void) {
    cancelAnimationFrame(frame ?? 0);
    frame = requestAnimationFrame(() => {
      if (section?.isConnected) focus();
    });
  }
  onCleanup(() => cancelAnimationFrame(frame ?? 0));
  return {
    ref(element: HTMLElement) {
      section = element;
    },
    capture(find?: () => HTMLElement | null | undefined) {
      const active = document.activeElement;
      previous = active instanceof HTMLElement && section?.contains(active) ? active : undefined;
      fallback = find;
    },
    detail() {
      nextFrame(() => {
        const candidates = section?.querySelectorAll<HTMLElement>(
          '[data-panabot-back], [data-detail-focus], .side-panel-pane-close',
        );
        for (const element of candidates ?? []) {
          if (element.checkVisibility()) {
            element.focus({ preventScroll: true });
            break;
          }
        }
      });
    },
    restore() {
      const savedPrevious = previous;
      const savedFallback = fallback;
      previous = undefined;
      fallback = undefined;
      const attempt = (remaining: number) => {
        nextFrame(() => {
          const target =
            savedPrevious?.isConnected && savedPrevious.checkVisibility()
              ? savedPrevious
              : savedFallback?.();
          if (target?.isConnected && target.checkVisibility()) {
            target.focus({ preventScroll: true });
            return;
          }
          if (remaining > 0) attempt(remaining - 1);
        });
      };
      attempt(3);
    },
    find(selector: string) {
      return section?.querySelector<HTMLElement>(selector);
    },
    width() {
      return section?.clientWidth ?? 0;
    },
  };
}

export function closeSectionOnEscape(event: KeyboardEvent, close: () => void) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('[role="menu"], [role="listbox"], [aria-expanded="true"]')
  )
    return;
  event.preventDefault();
  close();
}
