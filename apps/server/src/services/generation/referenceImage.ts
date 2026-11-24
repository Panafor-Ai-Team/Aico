import sharp from 'sharp';

import { fetchImageFromUrl } from './index';

/**
 * Formats the image-edit endpoints accept as-is. Anything else that sharp can decode
 * (SVG above all — logos are usually vectors) is rasterized to PNG first, because the
 * upstream answers `400 ... rejected the image request` for e.g. `image/svg+xml`.
 */
const EDITABLE_FORMATS = new Set(['jpeg', 'png', 'webp']);

const MAX_EDGE = 2048;
/** 2x raster density for vector sources, so a small SVG still yields a crisp PNG. */
const VECTOR_DENSITY = 144;

export const isEditableReferenceFormat = (format: string | undefined): boolean =>
  !!format && EDITABLE_FORMATS.has(format);

interface ReferenceImageParams {
  imageUrl?: null | string;
  imageUrls?: null | string[];
}

/**
 * Normalizes a reference image URL so the model can actually edit it.
 * Returns the original URL when it is already PNG/JPEG/WebP; otherwise a PNG data URL.
 */
export const toEditableReferenceImage = async (url: string): Promise<string> => {
  const { buffer } = await fetchImageFromUrl(url);

  let format: string | undefined;
  try {
    ({ format } = await sharp(buffer).metadata());
  } catch (error) {
    throw new Error(
      `Reference image is not a supported image: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  if (isEditableReferenceFormat(format)) return url;

  try {
    const png = await sharp(buffer, { density: VECTOR_DENSITY })
      .resize({ fit: 'inside', height: MAX_EDGE, width: MAX_EDGE })
      .png()
      .toBuffer();

    return `data:image/png;base64,${png.toString('base64')}`;
  } catch (error) {
    throw new Error(
      `Reference image (${format || 'unknown'}) could not be converted to PNG: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
};

/** Applies {@link toEditableReferenceImage} to every reference image a request carries. */
export const withEditableReferences = async <T extends ReferenceImageParams>(
  params: T,
): Promise<T> => {
  const single = typeof params.imageUrl === 'string' && params.imageUrl.trim() !== '';
  const many = Array.isArray(params.imageUrls) && params.imageUrls.length > 0;
  if (!single && !many) return params;

  const [imageUrl, imageUrls] = await Promise.all([
    single ? toEditableReferenceImage(params.imageUrl!) : params.imageUrl,
    many ? Promise.all(params.imageUrls!.map(toEditableReferenceImage)) : params.imageUrls,
  ]);

  return { ...params, imageUrl, imageUrls };
};
