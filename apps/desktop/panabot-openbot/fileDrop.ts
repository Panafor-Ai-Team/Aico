import { createSignal, onCleanup } from 'solid-js';

export function createFileDrop(enabled: () => boolean, attach: (files: File[]) => Promise<void>) {
  const [active, setActive] = createSignal(false);
  let timeout: number | undefined;

  function reset() {
    window.clearTimeout(timeout);
    setActive(false);
  }
  onCleanup(() => window.clearTimeout(timeout));

  function over(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    const allowed = enabled();
    event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
    setActive(allowed);
    // Canceled desktop drags can end without firing dragleave inside the frame.
    window.clearTimeout(timeout);
    timeout = window.setTimeout(reset, 1000);
  }

  function leave(event: DragEvent & { currentTarget: HTMLElement }) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
      return;
    reset();
  }

  function drop(event: DragEvent) {
    reset();
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    if (enabled()) void attach(Array.from(event.dataTransfer.files));
  }

  return { active, drop, leave, over, reset };
}
