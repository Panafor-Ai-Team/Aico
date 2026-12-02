import { Blob as NodeBlob } from 'node:buffer';

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeMonoWave } from './device/audio';
import { localVoice } from './useLocalSpeech';
import { useNativeDictation } from './useNativeDictation';

const bridge = vi.hoisted(() => ({
  cancelDictation: vi.fn(async () => {}),
  chooseVoiceModel: vi.fn(),
  dictationStatus: vi.fn(),
  transcribe: vi.fn(),
}));
vi.mock('@/utils/electron/ipc', () => ({ ensureElectronIpc: () => ({ panabotDevice: bridge }) }));
const scope = { organizationId: null, ownerKey: 'viewer' };
const props = { disabled: false, locale: 'fa-IR', onText: vi.fn(), scope };
const originalDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  if (originalDevices) Object.defineProperty(navigator, 'mediaDevices', originalDevices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});
function recorder() {
  const stopTrack = vi.fn();
  const mic = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }));
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: mic },
  });
  class Recorder {
    static isTypeSupported = () => true;
    mimeType = 'audio/webm';
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    state = 'inactive';
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['synthetic audio']) });
      this.onstop?.();
    }
  }
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return {
          duration: 1,
          getChannelData: () => new Float32Array(16000),
          numberOfChannels: 1,
          sampleRate: 16000,
        };
      }
    },
  );
  return { mic, stopTrack };
}

describe('native offline dictation', () => {
  it('never probes Chromium speech recognition or opens the mic when no local engine is installed', async () => {
    const chromium = vi.fn(() => {
      throw new Error('unsupported renderer binder');
    });
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, get: chromium });
    const { mic } = recorder();
    bridge.dictationStatus.mockResolvedValue({ engine: false, model: false });
    try {
      const { result } = renderHook(() => useNativeDictation(props));
      await waitFor(() => expect(result.current.capability?.engine).toBe(false));
      act(() => result.current.toggle());
      expect(chromium).not.toHaveBeenCalled();
      expect(mic).not.toHaveBeenCalled();
      expect(bridge.transcribe).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, 'SpeechRecognition');
    }
  });

  it('opens the native model chooser only on request, and leaves missing support disabled on cancellation', async () => {
    bridge.dictationStatus.mockResolvedValue({ engine: true, model: false });
    bridge.chooseVoiceModel.mockResolvedValue(false);
    const { result } = renderHook(() => useNativeDictation(props));
    await waitFor(() => expect(result.current.capability?.engine).toBe(true));
    expect(bridge.chooseVoiceModel).not.toHaveBeenCalled();
    await act(async () => result.current.chooseModel());
    expect(bridge.chooseVoiceModel).toHaveBeenCalledWith({ scope });
    expect(result.current.capability?.model).toBe(false);
  });

  it('stops the microphone and discards audio on unmount before decoding or sending anything', async () => {
    const { mic, stopTrack } = recorder();
    bridge.dictationStatus.mockResolvedValue({ engine: true, model: true });
    const { result, unmount } = renderHook(() => useNativeDictation(props));
    await waitFor(() => expect(result.current.capability?.model).toBe(true));
    expect(mic).not.toHaveBeenCalled();
    act(() => result.current.toggle());
    await waitFor(() => expect(result.current.phase).toBe('recording'));
    unmount();
    expect(stopTrack).toHaveBeenCalled();
    expect(bridge.transcribe).not.toHaveBeenCalled();
    expect(props.onText).not.toHaveBeenCalled();
  });

  it('sends a bounded WAV only to native dictation and appends the transcript to the unsent prompt', async () => {
    recorder();
    vi.stubGlobal('Blob', NodeBlob);
    bridge.dictationStatus.mockResolvedValue({ engine: true, model: true });
    bridge.transcribe.mockResolvedValue('یادداشت جلسه');
    const { result } = renderHook(() => useNativeDictation(props));
    await waitFor(() => expect(result.current.capability?.model).toBe(true));
    act(() => result.current.toggle());
    await waitFor(() => expect(result.current.phase).toBe('recording'));
    expect(bridge.transcribe).not.toHaveBeenCalled();
    act(() => result.current.toggle());
    await waitFor(() => expect(props.onText).toHaveBeenCalledExactlyOnceWith('یادداشت جلسه'));
    const [call] = bridge.transcribe.mock.calls[0];
    expect(call).toMatchObject({ id: expect.any(String), language: 'fa', scope });
    expect(call.audio.byteLength).toBe(32_044);
    expect(result.current.phase).toBe('idle');
  });

  it('encodes bounded 16 kHz mono PCM and accepts only installed OS voices for playback', () => {
    const encoded = encodeMonoWave([Float32Array.of(-1, 1, 0)], 16000);
    const view = new DataView(encoded.buffer);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(46, true)).toBe(32767);
    const voice = (lang: string, localService: boolean): SpeechSynthesisVoice => ({
      default: false,
      lang,
      localService,
      name: lang,
      voiceURI: lang,
    });
    const voices = [voice('fa-IR', false), voice('en-GB', true), voice('en-US', true)];
    expect(localVoice(voices, 'fa-IR')).toBeUndefined();
    expect(localVoice(voices, 'en-US')).toBe(voices[2]);
  });
});
