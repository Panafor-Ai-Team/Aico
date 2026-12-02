import { useEffect, useState } from 'react';

import { getPanabotBridge, type PanabotScope } from './bridge';

export function useLiveRun(scope: PanabotScope, active: boolean) {
  const [progress, setProgress] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    if (!active) {
      setProgress(null);
      return;
    }
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = document.hidden ? null : await getPanabotBridge().progress({ scope });
        if (!closed) setProgress(next);
      } catch {
        if (!closed) setProgress(null);
      } finally {
        if (!closed) timer = setTimeout(() => void poll(), 350);
      }
    };
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [active, scope]);
  return progress;
}
