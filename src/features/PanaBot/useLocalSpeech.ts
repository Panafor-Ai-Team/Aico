import { useCallback, useEffect, useRef, useState } from 'react';

export function localVoice(voices: SpeechSynthesisVoice[], locale: string) {
  const language = locale.toLowerCase().split('-')[0];
  const local = voices.filter(
    (voice) => voice.localService && voice.lang.toLowerCase().split('-')[0] === language,
  );
  return local.find((voice) => voice.lang.toLowerCase() === locale.toLowerCase()) ?? local[0];
}

export function useLocalSpeech(locale: string) {
  const [available, setAvailable] = useState(false);
  const [active, setActive] = useState<string>();
  const revision = useRef(0);
  const speaking = useRef(false);
  const stop = useCallback(() => {
    revision.current++;
    if (speaking.current) window.speechSynthesis?.cancel();
    speaking.current = false;
    setActive(undefined);
  }, []);

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance !== 'function') return;
    const refresh = () => setAvailable(Boolean(localVoice(synth.getVoices(), locale)));
    refresh();
    synth.addEventListener('voiceschanged', refresh);
    window.addEventListener('blur', stop);
    return () => {
      synth.removeEventListener('voiceschanged', refresh);
      window.removeEventListener('blur', stop);
      stop();
    };
  }, [locale, stop]);

  const read = (id: string, text: string) => {
    stop();
    const synth = window.speechSynthesis;
    const voice = synth && localVoice(synth.getVoices(), locale);
    if (!voice || typeof SpeechSynthesisUtterance !== 'function' || !text.trim()) return;
    const generation = revision.current;
    const chunks = text.match(/[\s\S]{1,450}(?:\s|$)|[\s\S]{1,450}/gu) ?? [];
    let index = 0;
    setActive(id);
    speaking.current = true;
    const next = () => {
      if (revision.current !== generation) return;
      const installed = synth
        .getVoices()
        .find((candidate) => candidate.localService && candidate.voiceURI === voice.voiceURI);
      if (index >= chunks.length || !installed) {
        stop();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunks[index++]);
      utterance.voice = installed;
      utterance.lang = installed.lang;
      utterance.onend = next;
      utterance.onerror = () => {
        if (revision.current === generation) stop();
      };
      synth.speak(utterance);
    };
    next();
  };
  return { active, available, read, stop };
}
