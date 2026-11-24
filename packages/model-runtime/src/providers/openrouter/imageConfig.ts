export const openRouterImageConfig = (aspectRatio?: string | null, resolution?: string | null) => {
  const ratio = aspectRatio && aspectRatio !== 'auto' ? aspectRatio : undefined;
  const size = resolution === '512' ? '0.5K' : resolution;
  if (!ratio && !size) return undefined;
  return { ...(ratio && { aspect_ratio: ratio }), ...(size && { image_size: size }) };
};
