import { useEffect, useMemo, useRef, useState } from 'react';

import type { PanabotAttachment, PanabotScope } from '../bridge';
import type { SendCommand } from '../useLocalWorkspace';
import { getBrowserBridge, type PanabotBrowserExcerpt, type PanabotBrowserState } from './native';

export function useBotBrowser(
  scope: PanabotScope,
  botId: string,
  send: SendCommand,
  initialAddress = '',
) {
  const [address, setAddress] = useState(initialAddress);
  const [state, setState] = useState<PanabotBrowserState | null>(null);
  const [error, setError] = useState<
    'browser.error' | 'browser.noSelection' | 'browser.invalidAddress'
  >();
  const [excerpt, setExcerpt] = useState<PanabotBrowserExcerpt>();
  const [prompt, setPrompt] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const generation = useRef(0);
  const live = useRef(false);
  const locked = useRef(false);
  const target = useMemo(() => ({ botId, scope }), [botId, scope]);
  const id = state?.id;
  const handle = useMemo(() => (id ? { ...target, id } : null), [id, target]);

  useEffect(() => {
    live.current = true;
    locked.current = false;
    setPending(false);
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const read = generation.current;
      try {
        if (!locked.current && !document.hidden) {
          const next = await getBrowserBridge().state(target);
          if (!closed && live.current && generation.current === read) {
            setState(next);
            setExcerpt((item) =>
              item?.origin === next?.origin && next?.owner === 'assistant' ? item : undefined,
            );
          }
        }
      } catch {
        if (!closed && live.current && generation.current === read) {
          setState(null);
          setExcerpt(undefined);
          setError('browser.error');
        }
      } finally {
        if (!closed && live.current) timer = setTimeout(() => void poll(), 2500);
      }
    };
    void poll();
    return () => {
      live.current = false;
      generation.current++;
      closed = true;
      clearTimeout(timer);
    };
  }, [target]);

  const act = async (operation: (current: () => boolean) => Promise<void>) => {
    if (locked.current || !live.current) return;
    locked.current = true;
    const ticket = ++generation.current;
    const current = () => live.current && generation.current === ticket;
    setPending(true);
    setError(undefined);
    setSent(false);
    try {
      await operation(current);
    } catch (failure) {
      if (!current()) return;
      const message = failure instanceof Error ? failure.message : '';
      setError(
        message.includes('PANABOT_BROWSER_NO_SELECTION')
          ? 'browser.noSelection'
          : message.includes('PANABOT_BROWSER_URL')
            ? 'browser.invalidAddress'
            : 'browser.error',
      );
    } finally {
      if (current()) {
        locked.current = false;
        setPending(false);
      }
    }
  };

  return {
    address,
    error,
    excerpt,
    handle,
    pending,
    prompt,
    sent,
    setAddress,
    setPrompt,
    state,
    open: () =>
      act(async (current) => {
        const next = await getBrowserBridge().open({ ...target, url: address.trim() });
        if (current()) {
          setState(next);
          setExcerpt(undefined);
        }
      }),
    toggleControl: () =>
      act(async (current) => {
        if (!state || !handle) return;
        const owner = state.owner === 'human' ? 'assistant' : 'human';
        const next = await getBrowserBridge().control({ ...handle, owner });
        if (current()) {
          setState(next);
          setExcerpt(undefined);
        }
      }),
    close: () =>
      act(async (current) => {
        if (!handle) return;
        await getBrowserBridge().close(handle);
        if (current()) {
          setState(null);
          setExcerpt(undefined);
          setAddress('');
        }
      }),
    preview: () =>
      act(async (current) => {
        if (!handle || state?.owner !== 'assistant') return;
        const selected = await getBrowserBridge().selection(handle);
        if (current()) setExcerpt(selected);
      }),
    attachExcerpt: (onAttach: (file: PanabotAttachment) => void) =>
      act(async (current) => {
        if (!handle || !excerpt || state?.owner !== 'assistant') return;
        const file = await getBrowserBridge().attachSelection({ ...handle, token: excerpt.token });
        if (current()) {
          onAttach(file);
          setExcerpt(undefined);
        }
      }),
    submit: () =>
      act(async (current) => {
        if (!prompt.trim() || !handle || !excerpt || state?.owner !== 'assistant') return;
        const file = await getBrowserBridge().attachSelection({ ...handle, token: excerpt.token });
        if (!current()) return;
        const result = await send({
          attachmentIds: [file.id],
          botId,
          prompt: prompt.trim(),
          type: 'startRun',
        });
        if (current() && result) {
          setSent(true);
          setPrompt('');
          setExcerpt(undefined);
        }
      }),
  };
}
