// https://developers.google.com/speed/webp/docs/riff_container
const encoder = new TextEncoder();

function chunkHeader(tag: string, size: number) {
  const header = new Uint8Array(8);
  header.set(encoder.encode(tag));
  new DataView(header.buffer).setUint32(4, size, true);
  return header;
}

function write24(target: Uint8Array<ArrayBuffer>, offset: number, value: number) {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >> 8) & 0xff;
  target[offset + 2] = (value >> 16) & 0xff;
}

export async function encodeWebpFrame(blob: Blob) {
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  const parts: ArrayBuffer[] = [];
  let hasImage = false;
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const tag = new TextDecoder().decode(new Uint8Array(bytes, offset, 4));
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size & 1);
    if (end > bytes.byteLength) break;
    if (tag === 'ALPH' || tag === 'VP8 ' || tag === 'VP8L') parts.push(bytes.slice(offset, end));
    if (tag === 'VP8 ' || tag === 'VP8L') hasImage = true;
    offset = end;
  }
  if (!hasImage) throw new Error('Canvas did not produce a WebP frame.');
  return parts;
}

export function animatedWebp(size: number, frames: { duration: number; parts: ArrayBuffer[] }[]) {
  const extended = new Uint8Array(10);
  extended[0] = 0x12; // alpha + animation
  write24(extended, 4, size - 1);
  write24(extended, 7, size - 1);
  const loop = new Uint8Array(6); // transparent background, loop forever
  const blocks: BlobPart[] = [
    encoder.encode('WEBP'),
    chunkHeader('VP8X', extended.length),
    extended,
    chunkHeader('ANIM', loop.length),
    loop,
  ];
  let sizeBytes = 4 + 8 + extended.length + 8 + loop.length;
  for (const { duration, parts } of frames) {
    const payload = new Uint8Array(16);
    write24(payload, 6, size - 1);
    write24(payload, 9, size - 1);
    write24(payload, 12, duration);
    payload[15] = 2; // replace the whole frame, including transparent pixels
    const length = payload.length + parts.reduce((sum, part) => sum + part.byteLength, 0);
    blocks.push(chunkHeader('ANMF', length), payload, ...parts);
    sizeBytes += 8 + length;
  }
  return new Blob([chunkHeader('RIFF', sizeBytes), ...blocks], { type: 'image/webp' });
}
