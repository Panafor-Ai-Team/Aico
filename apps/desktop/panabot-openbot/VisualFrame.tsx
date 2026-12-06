import { createEffect, createSignal, onCleanup } from 'solid-js';

/**
 * Renders LLM-generated HTML inside an opaque-origin sandboxed iframe served
 * from `/visual-host.html`, which enforces `connect-src 'none'` while allowing
 * inline scripts/styles without loosening the parent `app://panabot/` CSP.
 */
export function VisualFrame(props: { height?: number; html: string; title: string }) {
  const [frame, setFrame] = createSignal<HTMLIFrameElement>();
  const [ready, setReady] = createSignal(false);

  const sendHtml = (target: HTMLIFrameElement | undefined, html: string) => {
    target?.contentWindow?.postMessage({ html, type: 'panabot:visual' }, '*');
  };

  createEffect(
    () => frame(),
    (el) => {
      if (!el) return;
      const onMessage = (event: MessageEvent) => {
        if (event.source === el.contentWindow && event.data?.type === 'panabot:visual-ready') {
          setReady(true);
          sendHtml(el, props.html);
        }
      };
      window.addEventListener('message', onMessage);
      onCleanup(() => window.removeEventListener('message', onMessage));
    },
  );

  createEffect(
    () => [frame(), ready(), props.html] as const,
    ([el, isReady, html]) => {
      if (el && isReady) sendHtml(el, html);
    },
  );

  return (
    <iframe
      class="panabot-visual-iframe"
      ref={setFrame}
      sandbox="allow-scripts"
      src="/visual-host.html"
      style={{ height: `${props.height ?? 280}px` }}
      title={props.title}
    />
  );
}
