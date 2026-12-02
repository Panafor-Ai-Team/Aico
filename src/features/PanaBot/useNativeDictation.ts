import { useEffect, useRef, useState } from 'react';

import { selectRecordingMimeType } from '@/features/ChatInput/VoiceMessage/mediaRecorder';
import { ensureElectronIpc } from '@/utils/electron/ipc';

import type { PanabotDeviceBridge } from '../../../apps/desktop/src/common/panabot/device';
import type { PanabotScope } from './bridge';
import { decodeRecording } from './device/audio';

const device = (): PanabotDeviceBridge => ensureElectronIpc().panabotDevice;
export interface DictationProps {
  disabled: boolean;
  locale: string;
  onText: (text: string) => void;
  scope: PanabotScope;
}
interface Recording {
  cancelled: boolean;
  id: string;
  recorder?: MediaRecorder;
  stream?: MediaStream;
  timer?: ReturnType<typeof setTimeout>;
}

function release(job: Recording) {
  clearTimeout(job.timer);
  if (job.recorder?.state === 'recording') job.recorder.stop();
  job.stream?.getTracks().forEach((track) => track.stop());
}

export function useNativeDictation({ disabled, locale, onText, scope }: DictationProps) {
  const [capability, setCapability] = useState<{ engine: boolean; model: boolean }>();
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing' | 'opening'>('idle');
  const [error, setError] = useState<'dictation.error' | 'dictation.modelError'>();
  const live = useRef(false);
  const active = useRef<Recording | null>(null);
  const append = useRef(onText);
  append.current = onText;
  useEffect(() => {
    live.current = true;
    let closed = false;
    const refresh = async () => {
      try {
        const result = await device().dictationStatus({ scope });
        if (!closed) setCapability(result);
      } catch {
        if (!closed) setCapability({ engine: false, model: false });
      }
    };
    const abort = () => {
      const job = active.current;
      if (!job) return;
      job.cancelled = true;
      active.current = null;
      release(job);
      void device()
        .cancelDictation({ id: job.id, scope })
        .catch(() => {});
      if (!closed) setPhase('idle');
    };
    const onBlur = () => {
      if (active.current?.recorder) abort();
    };
    const visibility = () => {
      if (document.hidden) abort();
    };
    void refresh();
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      closed = true;
      live.current = false;
      abort();
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [scope]);

  const begin = async () => {
    if (disabled || active.current || !capability?.engine || !capability.model) return;
    const job: Recording = { cancelled: false, id: crypto.randomUUID() };
    active.current = job;
    setPhase('opening');
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1 },
        video: false,
      });
      if (job.cancelled || !live.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      job.stream = stream;
      const mimeType = selectRecordingMimeType(MediaRecorder);
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      job.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (!job.cancelled && event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (active.current === job) {
          job.cancelled = true;
          active.current = null;
          release(job);
          setPhase('idle');
          setError('dictation.error');
        }
      };
      recorder.onstop = async () => {
        clearTimeout(job.timer);
        stream.getTracks().forEach((track) => track.stop());
        if (job.cancelled || active.current !== job) return;
        setPhase('transcribing');
        try {
          const audio = await decodeRecording(chunks, recorder.mimeType);
          if (job.cancelled || active.current !== job) return;
          const language = locale.toLowerCase().split('-')[0];
          const text = await device().transcribe({ audio, id: job.id, language, scope });
          if (live.current && active.current === job) {
            if (text) append.current(text);
            else setError('dictation.error');
          }
        } catch {
          if (live.current && active.current === job) setError('dictation.error');
        } finally {
          if (active.current === job) {
            active.current = null;
            if (live.current) setPhase('idle');
          }
        }
      };
      recorder.start(1000);
      setPhase('recording');
      job.timer = setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, 60_000);
    } catch {
      release(job);
      if (active.current === job) {
        active.current = null;
        if (live.current) {
          setPhase('idle');
          setError('dictation.error');
        }
      }
    }
  };

  const chooseModel = async () => {
    setPhase('opening');
    setError(undefined);
    try {
      if (await device().chooseVoiceModel({ scope })) {
        const next = await device().dictationStatus({ scope });
        if (live.current) setCapability(next);
      }
    } catch {
      if (live.current) setError('dictation.modelError');
    } finally {
      if (live.current) setPhase('idle');
    }
  };
  const toggle = () => {
    if (phase === 'recording') active.current?.recorder?.stop();
    else void begin();
  };
  const canRecord =
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder === 'function' &&
    typeof OfflineAudioContext === 'function' &&
    ['fa', 'en', 'fr'].includes(locale.toLowerCase().split('-')[0]);
  return { capability, canRecord, chooseModel, error, phase, toggle };
}
