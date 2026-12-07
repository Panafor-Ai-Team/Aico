import { createSignal } from 'solid-js';

import type { PanabotCommand, PanabotSnapshot } from '../src/common/panabot/contracts';
import {
  type EmbeddedWorkspace,
  PANACHAT_ORIGIN,
  type WorkspaceAction,
  type WorkspaceMessage,
  type WorkspaceRequest,
} from './contract';

type WithoutCommandId<T> = T extends unknown ? Omit<T, 'commandId'> : never;
export type CommandInput = WithoutCommandId<PanabotCommand>;

export function connectWorkspace() {
  const [state, setState] = createSignal<EmbeddedWorkspace>();
  const [progress, setProgress] = createSignal<{
    activeTool?: string;
    id: string;
    text: string;
  } | null>(null);
  const [commands, setCommands] = createSignal(0);
  const [active, setActive] = createSignal(false);
  let port: MessagePort | undefined;
  let sequence = 0;
  const instance = crypto.randomUUID();
  const pending = new Map<
    number,
    (message: Extract<WorkspaceMessage, { type: 'response' }>) => void
  >();
  const ready = () =>
    window.parent.postMessage({ instance, type: 'panabot:ready' }, PANACHAT_ORIGIN);

  function bind(event: MessageEvent) {
    if (event.source !== window.parent || event.origin !== PANACHAT_ORIGIN) return;
    if (event.data?.type === 'panabot:ping' || event.data?.type === 'panabot:probe') {
      ready();
      return;
    }
    if (event.data?.type !== 'panabot:connect' || event.ports.length !== 1) return;
    const next = event.ports[0];
    if (!next) return;
    port?.close();
    for (const [id, settle] of pending)
      settle({ error: 'PANABOT_UNAVAILABLE', id, type: 'response' });
    port = next;
    let rendering = false;
    next.onmessage = ({ data }: MessageEvent<WorkspaceMessage>) => {
      if (port !== next) return;
      if (data.type === 'activate') setActive(true);
      if (data.type === 'state') {
        setState(data.state);
        if (!rendering) {
          rendering = true;
          // Give the workspace and its theme a paint before the host uncovers the frame.
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (port === next) next.postMessage({ type: 'rendered' });
            });
          });
        }
      }
      if (data.type === 'progress') setProgress(data.progress);
      if (data.type === 'response') pending.get(data.id)?.(data);
    };
    next.postMessage({ type: 'connected' });
  }

  window.addEventListener('message', bind);
  ready();

  function request<Result = unknown>(action: WorkspaceAction): Promise<Result> {
    if (!port) return Promise.reject(new Error('PANABOT_UNAVAILABLE'));
    const id = ++sequence;
    const message: WorkspaceRequest = { action, id, type: 'request' };
    return new Promise((resolve, reject) => {
      const timer =
        action.type === 'dictate'
          ? undefined
          : window.setTimeout(() => {
              pending.delete(id);
              reject(new Error('PANABOT_UNAVAILABLE'));
            }, 120_000);
      pending.set(id, (response) => {
        window.clearTimeout(timer);
        pending.delete(id);
        if ('error' in response) reject(new Error(response.error));
        else resolve(response.result as Result);
      });
      port?.postMessage(message);
    });
  }

  async function command(command: CommandInput, commandId: string = crypto.randomUUID()) {
    setCommands((count) => count + 1);
    try {
      const snapshot = await request<PanabotSnapshot>({
        command: { ...command, commandId },
        type: 'command',
      });
      setState((current) =>
        current && snapshot.sequence >= current.snapshot.sequence
          ? { ...current, snapshot }
          : current,
      );
      return snapshot;
    } finally {
      setCommands((count) => count - 1);
    }
  }

  return { active, command, commandPending: () => commands() > 0, progress, request, state };
}

export type WorkspaceClient = ReturnType<typeof connectWorkspace>;
