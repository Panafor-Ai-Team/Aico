import { describe, expect, it } from 'vitest';

import { mediaContentParts } from './managedModel';

describe('mediaContentParts (QA B08)', () => {
  it('returns undefined for plain text messages', () => {
    expect(mediaContentParts({ content: 'hello' })).toBeUndefined();
  });

  it('sends image attachments as image_url parts', () => {
    const parts = mediaContentParts({
      content: 'look at this',
      mediaParts: [
        { dataUrl: 'data:image/png;base64,AAA', mimeType: 'image/png', name: 'chart.png' },
      ],
    });
    expect(parts).toEqual([
      { text: 'look at this', type: 'text' },
      { image_url: { url: 'data:image/png;base64,AAA' }, type: 'image_url' },
    ]);
  });

  it('never sends audio attachments as image_url parts', () => {
    const parts = mediaContentParts({
      content: 'listen to this',
      mediaParts: [
        { dataUrl: 'data:audio/mpeg;base64,AAA', mimeType: 'audio/mpeg', name: 'voice.mp3' },
        { dataUrl: 'data:video/mp4;base64,BBB', mimeType: 'video/mp4', name: 'clip.mp4' },
      ],
    });
    expect(parts?.filter((p) => p.type === 'image_url')).toEqual([]);
    expect(parts).toContainEqual({
      text: '[Audio attachment attached: voice.mp3 (audio/mpeg)]',
      type: 'text',
    });
    expect(parts).toContainEqual({
      text: '[Video attachment attached: clip.mp4 (video/mp4)]',
      type: 'text',
    });
  });
});
