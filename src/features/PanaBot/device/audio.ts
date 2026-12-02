// The native recognizer accepts only canonical mono 16 kHz, signed 16-bit PCM.
export function encodeMonoWave(channels: Float32Array[], sampleRate: number) {
  if (
    sampleRate !== 16000 ||
    !channels.length ||
    !channels[0].length ||
    channels.some((channel) => channel.length !== channels[0].length)
  )
    throw new Error('PANABOT_VOICE_AUDIO');
  const length = Math.min(60 * sampleRate, channels[0].length);
  const buffer = new ArrayBuffer(44 + length * 2);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const tag = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset);
  tag(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i] / channels.length;
    sample = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return bytes;
}

export async function decodeRecording(chunks: Blob[], mime: string) {
  const blob = new Blob(chunks, { type: mime });
  if (!blob.size || blob.size > 8 * 1024 * 1024) throw new Error('PANABOT_VOICE_AUDIO');
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(await blob.arrayBuffer());
  if (audio.duration > 65 || audio.numberOfChannels > 8) throw new Error('PANABOT_VOICE_AUDIO');
  return encodeMonoWave(
    Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index)),
    audio.sampleRate,
  );
}
