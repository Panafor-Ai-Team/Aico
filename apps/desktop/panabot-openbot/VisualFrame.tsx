import { createEffect, createSignal } from 'solid-js';

/**
 * Renders LLM-generated HTML inside an opaque-origin sandboxed iframe served
 * from `/visual-host.html`, which enforces `connect-src 'none'` while allowing
 * inline scripts/styles without loosening the parent `app://panabot/` CSP.
 */
export function VisualFrame(props: { height?: number; html: string; title: string }) {
  const [frame, setFrame] = createSignal<HTMLIFrameElement>();
  const [revision, setRevision] = createSignal(0);

  const sendHtml = (target: HTMLIFrameElement | undefined, html: string) => {
    target?.contentWindow?.postMessage({ html, type: 'panabot:visual' }, '*');
  };

  createEffect(
    () => props.html,
    (_html, prev) => {
      if (prev !== undefined) setRevision((r) => r + 1);
    },
  );

  createEffect(
    () => frame(),
    (el) => {
      if (!el) return;
      const onMessage = (event: MessageEvent) => {
        if (event.source === el.contentWindow && event.data?.type === 'panabot:visual-ready') {
          sendHtml(el, props.html);
        }
      };
      window.addEventListener('message', onMessage);
      return () => window.removeEventListener('message', onMessage);
    },
  );

  return (
    <iframe
      class="panabot-visual-iframe"
      ref={setFrame}
      sandbox="allow-scripts"
      src={`/visual-host.html#${revision()}`}
      style={{ height: `${props.height ?? 280}px` }}
      title={props.title}
      onLoad={(e) => sendHtml(e.currentTarget, props.html)}
    />
  );
}
