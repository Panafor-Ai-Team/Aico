import { useCallback, useEffect, useState } from 'react';

import { getPanabotBridge, type PanabotScope } from '../bridge';

export function useComputerControl(scope: PanabotScope) {
  const [status, setStatus] = useState({ supported: false, botId: null as string | null });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { organizationId, ownerKey } = scope;
  const refresh = useCallback(
    () =>
      getPanabotBridge().computerStatus({ scope: { organizationId, ownerKey } }).then(setStatus),
    [organizationId, ownerKey],
  );

  useEffect(() => {
    const scope = { organizationId, ownerKey };
    const bridge = getPanabotBridge();
    let current = true;
    void bridge
      .computerStatus({ scope })
      .then((value) => {
        if (current) setStatus(value);
      })
      .catch(() => {});
    return () => {
      current = false;
      void bridge.stopComputer({ scope, sessionOnly: true }).catch(() => {});
    };
  }, [organizationId, ownerKey]);

  const active = Boolean(status.botId);
  useEffect(() => {
    if (!status.supported) return;
    const timer = setInterval(() => void refresh().catch(() => {}), active ? 250 : 750);
    return () => clearInterval(timer);
  }, [active, refresh, status.supported]);

  const change = useCallback(
    async (botId?: string) => {
      setBusy(true);
      setFailed(false);
      try {
        const currentScope = { organizationId, ownerKey };
        if (botId) await getPanabotBridge().startComputer({ scope: currentScope, botId });
        else await getPanabotBridge().stopComputer({ scope: currentScope });
        await refresh();
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [organizationId, ownerKey, refresh],
  );
  return { ...status, busy, failed, change };
}
