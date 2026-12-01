import { useCallback, useEffect, useRef, useState } from 'react';

import { useSingleton } from '@/hooks/useSingleton';

import {
  type CommandInput,
  getPanabotBridge,
  type PanabotScope,
  type PanabotSnapshot,
} from './bridge';

export type WorkspaceError = 'error.operation' | 'error.conflict' | 'error.load';
export type SendCommand = (command: CommandInput) => Promise<PanabotSnapshot | undefined>;

// Each mounted workspace owns its results, pending operation and retry IDs. Switching
// identity or organization unmounts it before another scope can display any of these.
export function useLocalWorkspace(scope: PanabotScope) {
  const [snapshot, setSnapshot] = useState<PanabotSnapshot>();
  const [error, setError] = useState<WorkspaceError>();
  const [busy, setBusy] = useState(false);
  const latest = useRef<PanabotSnapshot | undefined>(undefined);
  const live = useRef(false);
  const pending = useRef(false);
  const retries = useSingleton(() => new Map<string, string>());
  const epoch = useRef(0);
  const hasActiveRun =
    snapshot?.runs.some(({ status }) => status === 'queued' || status === 'running') ?? false;

  const apply = useCallback((next: PanabotSnapshot, observed: number) => {
    if (
      !live.current ||
      epoch.current !== observed ||
      (latest.current && next.sequence < latest.current.sequence)
    )
      return;
    latest.current = next;
    setSnapshot(next);
  }, []);

  const clearOnAccessLoss = useCallback(
    (error: unknown) => {
      if (!live.current) return;
      if (
        scope.organizationId ||
        (error instanceof Error &&
          /PANABOT_(?:SIGN_IN|SCOPE_DENIED|WORKSPACE_CLOSED|CONSENT_REQUIRED)/u.test(error.message))
      ) {
        epoch.current++;
        latest.current = undefined;
        retries.clear();
        setSnapshot(undefined);
      }
      setError('error.load');
    },
    [retries, scope.organizationId],
  );

  const refresh = useCallback(async () => {
    const observed = epoch.current;
    try {
      apply(await getPanabotBridge().snapshot({ scope }), observed);
      if (live.current) setError((previous) => (previous === 'error.load' ? undefined : previous));
    } catch (error) {
      clearOnAccessLoss(error);
    }
  }, [apply, clearOnAccessLoss, scope]);

  useEffect(() => {
    live.current = true;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (closed) return;
      try {
        if (document.visibilityState !== 'hidden') {
          const current = latest.current;
          if (
            !current ||
            (await getPanabotBridge().events({ afterSequence: current.sequence, scope })).length > 0
          )
            await refresh();
        }
      } catch (error) {
        if (!closed) clearOnAccessLoss(error);
      } finally {
        if (!closed) timer = setTimeout(() => void poll(), hasActiveRun ? 350 : 2500);
      }
    };
    void poll();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      closed = true;
      live.current = false;
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [clearOnAccessLoss, hasActiveRun, refresh, scope]);

  const operation = async <T>(task: () => Promise<T>) => {
    if (!live.current || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await task();
      if (live.current) return result;
    } catch (failure) {
      if (live.current) {
        setError(
          failure instanceof Error && failure.message.includes('PANABOT_REVISION_CONFLICT')
            ? 'error.conflict'
            : 'error.operation',
        );
        await refresh();
      }
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  };

  const send: SendCommand = async (input) =>
    operation(async () => {
      const observed = epoch.current;
      const fingerprint = JSON.stringify(input);
      const commandId = retries.get(fingerprint) ?? crypto.randomUUID();
      retries.set(fingerprint, commandId);
      const next = await getPanabotBridge().send({ command: { ...input, commandId }, scope });
      retries.delete(fingerprint);
      apply(next, observed);
      return next;
    });

  const attachFile = () =>
    operation(async () => {
      const file = await getPanabotBridge().attachFile({ scope });
      if (file) await refresh();
      return file;
    });
  const openArtifact = (id: string) =>
    operation(() => getPanabotBridge().openArtifact({ id, scope }));

  return { attachFile, busy, error, openArtifact, refresh, send, snapshot };
}
