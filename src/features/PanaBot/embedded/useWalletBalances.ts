import { useCallback, useEffect, useRef, useState } from 'react';

import { useClientDataSWR } from '@/libs/swr';

import type {
  PanabotWalletBalance,
  PanabotWalletCharge,
} from '../../../../apps/desktop/src/common/panabot/contracts';
import { getPanabotBridge, type PanabotScope, type PanabotSnapshot } from '../bridge';

type Payer = string | null;
type PendingBalance = Partial<PanabotWalletCharge>;
const reconcileDelays = [0, 1500, 4000, 8000];

export function useWalletBalances(scope: PanabotScope, snapshot?: PanabotSnapshot) {
  // Personal billing sources are the account's list of payable wallets.
  // The active workspace still governs models, runs, and the selected payer.
  const ownerKey = scope.ownerKey;
  const { data, isLoading, mutate } = useClientDataSWR<PanabotWalletBalance[]>(
    snapshot ? ['panabot-wallet-balances', ownerKey] : null,
    () =>
      getPanabotBridge().walletBalances({
        scope: { organizationId: null, ownerKey },
        syncLive: false,
      }),
    { dedupingInterval: 5000, shouldRetryOnError: false },
  );
  const [pending, setPending] = useState(() => new Map<Payer, PendingBalance>());
  const observed = useRef<Set<string> | undefined>(undefined);
  const inFlight = useRef<Promise<PanabotWalletBalance[] | undefined> | undefined>(undefined);
  const refresh = useCallback(
    (syncLive = true) => {
      inFlight.current ??= mutate(
        getPanabotBridge().walletBalances({ scope: { organizationId: null, ownerKey }, syncLive }),
        { revalidate: false },
      )
        .catch(() => undefined)
        .finally(() => {
          inFlight.current = undefined;
        });
      return inFlight.current;
    },
    [mutate, ownerKey],
  );

  useEffect(() => {
    if (!snapshot) return;
    const receipts = snapshot.runs.flatMap(
      (run) =>
        run.requests?.filter(
          (receipt) =>
            receipt.status === 'completed' ||
            ((run.status === 'needs_review' || run.status === 'cancelled') &&
              receipt.status === 'sent'),
        ) ?? [],
    );
    const previous = observed.current;
    if (!previous) {
      observed.current = new Set(receipts.map(({ id }) => id));
      return;
    }
    const next = receipts.filter(({ id }) => !previous.has(id));
    for (const { id } of next) previous.add(id);
    if (!next.length) return;
    setPending((current) => {
      const updated = new Map(current);
      for (const receipt of next) {
        const payer = receipt.organizationId;
        const existing = updated.get(payer);
        const beforePi =
          receipt.walletCharge?.beforePi ??
          Number(data?.find((balance) => balance.organizationId === payer)?.remainingPi);
        const afterPi = receipt.walletCharge?.estimatedRemainingPi;
        // Use the request's pre-dispatch reading. A refresh may already include
        // this charge, so subtracting again from the visible cache is unsafe.
        updated.set(payer, {
          beforePi: existing?.beforePi ?? (Number.isFinite(beforePi) ? beforePi : undefined),
          estimatedRemainingPi:
            existing?.estimatedRemainingPi === undefined
              ? afterPi
              : Math.min(existing.estimatedRemainingPi, afterPi ?? Infinity),
        });
      }
      return updated;
    });
  }, [data, snapshot]);

  useEffect(() => {
    if (!pending.size) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const outstanding = new Map(pending);
    const reconcile = async (index: number) => {
      const balances = await refresh(index > 0);
      if (disposed) return;
      for (const balance of balances ?? []) {
        const expected = outstanding.get(balance.organizationId);
        if (!expected || balance.stale) continue;
        const actual = Number(balance.remainingPi);
        const confirmed =
          expected.estimatedRemainingPi === undefined
            ? expected.beforePi === undefined || actual < expected.beforePi
            : actual <= expected.estimatedRemainingPi;
        if (confirmed) outstanding.delete(balance.organizationId);
      }
      if (outstanding.size < pending.size) {
        setPending((current) => (current === pending ? outstanding : current));
      } else if (index + 1 < reconcileDelays.length) {
        timer = setTimeout(() => void reconcile(index + 1), reconcileDelays[index + 1]);
      } else {
        setPending((current) => (current === pending ? new Map() : current));
      }
    };
    void reconcile(0);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [pending, refresh]);

  return { balances: data, isLoading, pending, refresh };
}
