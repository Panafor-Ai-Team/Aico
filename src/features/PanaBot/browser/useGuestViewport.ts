import { useLayoutEffect, useRef } from 'react';

import { getBrowserBridge, type PanabotBrowserHandle, type PanabotViewport } from './native';

// The guest is a native view above the renderer. Hide it when shell overlays are
// visible; measure the intersection with scrolling/split containers in CSS pixels.
function visibleBounds(slot: HTMLDivElement): PanabotViewport | null {
  if (document.hidden || !slot.getClientRects().length) return null;
  for (const overlay of document.querySelectorAll(
    '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
  ))
    if (overlay.getClientRects().length) return null;
  const rect = slot.getBoundingClientRect();
  let left = Math.max(0, rect.left);
  let right = Math.min(window.innerWidth, rect.right);
  let top = Math.max(0, rect.top);
  let bottom = Math.min(window.innerHeight, rect.bottom);
  for (let node = slot.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const bounds = node.getBoundingClientRect();
    if (/auto|scroll|hidden|clip/u.test(style.overflowX)) {
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
    }
    if (/auto|scroll|hidden|clip/u.test(style.overflowY)) {
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
  }
  if (right - left < 8 || bottom - top < 8) return null;
  for (const [x, y] of [
    [left + 2, top + 2],
    [right - 2, top + 2],
    [right - 2, bottom - 2],
    [left + 2, bottom - 2],
    [(right + left) / 2, (top + bottom) / 2],
  ]) {
    const at = document.elementFromPoint(x, y);
    if (!at || !slot.contains(at)) return null;
  }
  return { height: bottom - top, width: right - left, x: left, y: top };
}

export function useGuestViewport(handle: PanabotBrowserHandle | null) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!handle || !slot.current) return;
    const element = slot.current;
    let last: string | undefined;
    let frame = 0;
    let closed = false;
    const measure = () => {
      if (closed) return;
      const bounds = visibleBounds(element);
      const next = JSON.stringify(bounds);
      if (next === last) return;
      last = next;
      void getBrowserBridge()
        .layout({ ...handle, bounds })
        .catch(() => {
          last = undefined;
        });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, {
      attributeFilter: ['style', 'class', 'hidden', 'data-state', 'aria-expanded'],
      attributes: true,
      childList: true,
      subtree: true,
    });
    document.addEventListener('scroll', schedule, true);
    document.addEventListener('visibilitychange', measure);
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('visibilitychange', measure);
      window.removeEventListener('resize', schedule);
      void getBrowserBridge()
        .layout({ ...handle, bounds: null })
        .catch(() => {});
    };
  }, [handle]);
  return slot;
}
