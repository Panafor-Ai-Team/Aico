import { desktopCapturer, screen } from 'electron';

export async function capturePrimaryDisplay(check: () => void): Promise<Buffer> {
  const display = screen.getPrimaryDisplay();
  const factor = Math.min(1, 2560 / display.size.width, 1440 / display.size.height);
  const thumbnailSize = {
    height: Math.max(1, Math.round(display.size.height * factor)),
    width: Math.max(1, Math.round(display.size.width * factor)),
  };
  check();
  const sources = await desktopCapturer
    .getSources({ fetchWindowIcons: false, thumbnailSize, types: ['screen'] })
    .catch(() => {
      throw new Error('PANABOT_SCREEN_PERMISSION');
    });
  check();
  const allEmptyIds = sources.length > 0 && sources.every((item) => !item.display_id);
  const target =
    sources.find((item) => item.display_id === String(display.id)) ??
    (allEmptyIds ? sources[0] : undefined);
  if (!target || target.thumbnail.isEmpty()) throw new Error('PANABOT_SCREEN_UNAVAILABLE');
  return target.thumbnail.toPNG();
}
