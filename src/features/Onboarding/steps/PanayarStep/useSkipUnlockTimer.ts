import { useEffect, useRef, useState } from 'react';

/** D-008: Skip is visible immediately on Panayar only and unlocks after 3s (within the 3–5s window). */
export const PANAYAR_SKIP_UNLOCK_MS = 3000;

const SKIP_UNLOCK_STORAGE_KEY = 'panayar-onboarding-skip-unlock-at';

const readOrCreateUnlockTimestamp = (unlockMs: number): number => {
  const fallback = Date.now() + unlockMs;
  try {
    const raw = sessionStorage.getItem(SKIP_UNLOCK_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    sessionStorage.setItem(SKIP_UNLOCK_STORAGE_KEY, String(fallback));
    return fallback;
  } catch {
    return fallback;
  }
};

export const clearPanayarSkipUnlockTimer = (): void => {
  try {
    sessionStorage.removeItem(SKIP_UNLOCK_STORAGE_KEY);
  } catch {
    // ignore storage errors in private mode
  }
};

interface UseSkipUnlockTimerOptions {
  onUnlocked?: (unlockMs: number) => void;
  unlockMs?: number;
}

export const useSkipUnlockTimer = ({
  onUnlocked,
  unlockMs = PANAYAR_SKIP_UNLOCK_MS,
}: UseSkipUnlockTimerOptions = {}) => {
  const unlockAtRef = useRef<number | null>(null);
  if (unlockAtRef.current === null) {
    unlockAtRef.current = readOrCreateUnlockTimestamp(unlockMs);
  }

  const computeRemaining = () => Math.max(0, (unlockAtRef.current ?? Date.now()) - Date.now());

  const [remainingMs, setRemainingMs] = useState<number>(computeRemaining);
  const announcedUnlockRef = useRef(remainingMs === 0);

  useEffect(() => {
    if (remainingMs <= 0) {
      if (!announcedUnlockRef.current) {
        announcedUnlockRef.current = true;
        onUnlocked?.(unlockMs);
      }
      return;
    }

    const intervalId = window.setInterval(() => {
      const next = computeRemaining();
      setRemainingMs(next);
      if (next <= 0) {
        window.clearInterval(intervalId);
        if (!announcedUnlockRef.current) {
          announcedUnlockRef.current = true;
          onUnlocked?.(unlockMs);
        }
      }
    }, 250);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [onUnlocked, remainingMs, unlockMs]);

  return {
    isLocked: remainingMs > 0,
    remainingSeconds: Math.ceil(remainingMs / 1000),
  };
};
