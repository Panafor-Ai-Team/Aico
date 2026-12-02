import { useCallback, useLayoutEffect, useRef, useState } from 'react';

interface Request {
  resolve: (text: string | null) => void;
}

export function useHostDictation(enabled: boolean) {
  const [displayed, setDisplayed] = useState<Request | null>(null);
  const pending = useRef<Request | null>(null);
  const start = useCallback(() => {
    if (!enabled) throw new Error('PANABOT_UNAVAILABLE');
    if (pending.current) throw new Error('PANABOT_VOICE_BUSY');
    return new Promise<string | null>((resolve) => {
      const request = { resolve };
      pending.current = request;
      setDisplayed(request);
    });
  }, [enabled]);
  useLayoutEffect(() => {
    // Activity keeps state while off screen, so discard an earlier panel on resume.
    setDisplayed(null);
    return () => {
      const active = pending.current;
      pending.current = null;
      active?.resolve(null);
    };
  }, [enabled]);
  const finish = (text: string | null) => {
    if (!displayed || pending.current !== displayed) return;
    pending.current = null;
    displayed.resolve(text);
    setDisplayed(null);
  };
  return { start, open: !!displayed, finish };
}
