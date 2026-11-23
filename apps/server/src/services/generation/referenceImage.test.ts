import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toEditableReferenceImage, withEditableReferences } from './referenceImage';

const { mockFetchImageFromUrl } = vi.hoisted(() => ({ mockFetchImageFromUrl: vi.fn() }));
vi.mock('./index', () => ({
  fetchImageFromUrl: mockFetchImageFromUrl,
}));

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#1e3a8a"/></svg>',
);

const serve = (buffer: Buffer, mimeType = 'image/svg+xml') =>
  mockFetchImageFromUrl.mockResolvedValue({ buffer, mimeType });

describe('toEditableReferenceImage', () => {
  beforeEach(() => {
    mockFetchImageFromUrl.mockReset();
  });

  it('rasterizes an SVG reference to a PNG data URL', async () => {
    serve(SVG);

    const result = await toEditableReferenceImage('https://example.com/logo.svg');

    expect(result).toMatch(/^data:image\/png;base64,/);
    const meta = await sharp(Buffer.from(result.split(',')[1], 'base64')).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBeGreaterThan(0);
    expect(meta.width).toBeLessThanOrEqual(2048);
  });

  it('keeps a PNG reference untouched', async () => {
    const png = await sharp(SVG).png().toBuffer();
    serve(png, 'image/png');

    await expect(toEditableReferenceImage('https://example.com/logo.png')).resolves.toBe(
      'https://example.com/logo.png',
    );
  });

  it('keeps a JPEG reference untouched even when it is labelled as SVG', async () => {
    const jpeg = await sharp(SVG).jpeg().toBuffer();
    serve(jpeg, 'image/svg+xml');

    await expect(toEditableReferenceImage('https://example.com/logo.svg')).resolves.toBe(
      'https://example.com/logo.svg',
    );
  });

  it('rejects bytes that are not an image', async () => {
    serve(Buffer.from('not an image'));

    await expect(toEditableReferenceImage('https://example.com/logo.svg')).rejects.toThrow(
      /not a supported image/,
    );
  });

  it('propagates a download failure', async () => {
    mockFetchImageFromUrl.mockRejectedValue(new Error('HTTP 404'));

    await expect(toEditableReferenceImage('https://example.com/missing.svg')).rejects.toThrow(
      'HTTP 404',
    );
  });
});

describe('withEditableReferences', () => {
  beforeEach(() => {
    mockFetchImageFromUrl.mockReset();
  });

  it('normalizes single and multiple references', async () => {
    serve(SVG);

    const params = await withEditableReferences({
      imageUrl: 'https://example.com/a.svg',
      imageUrls: ['https://example.com/b.svg'],
      prompt: 'redesign',
    });

    expect(params.prompt).toBe('redesign');
    expect(params.imageUrl).toMatch(/^data:image\/png;base64,/);
    expect(params.imageUrls).toHaveLength(1);
    expect(params.imageUrls![0]).toMatch(/^data:image\/png;base64,/);
  });

  it('returns params unchanged when there is no reference', async () => {
    const params = { imageUrl: null, prompt: 'generate' };

    await expect(withEditableReferences(params)).resolves.toBe(params);
    expect(mockFetchImageFromUrl).not.toHaveBeenCalled();
  });
});
