import { ImageGenerationManifest } from '@lobechat/builtin-tool-image-generation';
import { VideoGenerationManifest } from '@lobechat/builtin-tool-video-generation';
import { describe, expect, it } from 'vitest';

import { resolveMediaGenerationOffer } from './resolveMediaGenerationOffer';

describe('resolveMediaGenerationOffer', () => {
  it.each([
    ['لطفا یک تصویر از گربه بساز', 'image'],
    ['draw a picture of a cat', 'image'],
    ['یه کلیپ از دریا بساز', 'video'],
    ['Make a video of the sea', 'video'],
    ['یه فیلم ترسناک خوب می‌خوام', undefined],
    ['عکس‌العمل درست چیه؟', undefined],
    ['remove the docker image', undefined],
  ] as const)('offers the requested media type for %s', (content, type) => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content, role: 'user' }],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: type === 'image', video: type === 'video' });
  });

  it('offers nothing when the model cannot call tools', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'Generate an image of a cat', role: 'user' }],
        modelCanUseTools: false,
        toolMode: 'chat',
      }),
    ).toEqual({ image: false, video: false });
  });

  it('offers image in chat mode only for clear photo intent', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'hello', role: 'user' }],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: false, video: false });

    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'Generate an image of a red apple', role: 'user' }],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: true, video: false });
  });

  it('offers image for an attached-image edit without an image noun', () => {
    // Regression: "رنگشو زرد کن" + attached photo never offered generateImage.
    expect(
      resolveMediaGenerationOffer({
        messages: [
          {
            content: [
              { text: 'رنگشو زرد کن', type: 'text' },
              { image_url: { url: 'https://cdn.example.com/balloon.png' }, type: 'image_url' },
            ],
            role: 'user',
          },
        ],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: true, video: false });
  });

  it('offers image when the attachment travels as an imageList field', () => {
    // Live turn shape: plain-text content + imageList, no image_url parts.
    expect(
      resolveMediaGenerationOffer({
        messages: [
          {
            content: 'رنگشو زرد کن',
            imageList: [{ url: 'https://cdn.example.com/balloon.png' }],
            role: 'user',
          },
        ],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: true, video: false });
  });

  it('does not offer image for a question about an attached image', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [
          {
            content: [
              { text: 'what color is this car?', type: 'text' },
              { image_url: { url: 'https://cdn.example.com/car.png' }, type: 'image_url' },
            ],
            role: 'user',
          },
        ],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: false, video: false });
  });

  it('offers video in chat mode for clear video intent', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'Generate a 5 second video of waves', role: 'user' }],
        modelCanUseTools: true,
        toolMode: 'chat',
      }),
    ).toEqual({ image: false, video: true });
  });

  it('offers pinned media tools in agent mode without intent', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'hello', role: 'user' }],
        modelCanUseTools: true,
        plugins: [ImageGenerationManifest.identifier],
        toolMode: 'agent',
      }),
    ).toEqual({ image: true, video: false });

    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'hello', role: 'user' }],
        modelCanUseTools: true,
        plugins: [VideoGenerationManifest.identifier],
        toolMode: 'agent',
      }),
    ).toEqual({ image: false, video: true });
  });

  it('does not offer unpinned media tools in agent mode without intent', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'explain photosynthesis', role: 'user' }],
        modelCanUseTools: true,
        plugins: [],
        toolMode: 'agent',
      }),
    ).toEqual({ image: false, video: false });
  });

  it('respects custom mode pin-only rules', () => {
    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'Generate an image of a cat', role: 'user' }],
        modelCanUseTools: true,
        plugins: [],
        toolMode: 'custom',
      }),
    ).toEqual({ image: false, video: false });

    expect(
      resolveMediaGenerationOffer({
        messages: [{ content: 'hello', role: 'user' }],
        modelCanUseTools: true,
        plugins: [ImageGenerationManifest.identifier],
        toolMode: 'custom',
      }),
    ).toEqual({ image: true, video: false });
  });
});
