import { getDesktopReleaseResponse } from '@/server/services/desktop/releaseAsset';

type RouteContext = {
  params: Promise<{
    channel: string;
    filename: string;
  }>;
};

/**
 * GET / HEAD /desktop-releases/[channel]/[filename]
 *
 * Streams the latest desktop update manifest (`stable*.yml` / `latest*.yml`) or
 * installer binary from the host-mounted `DESKTOP_RELEASES_DIR` so PanaChat
 * desktop clients update directly from our server instead of GitHub Releases.
 */
export const GET = async (req: Request, context: RouteContext) => {
  const { channel, filename } = await context.params;

  return getDesktopReleaseResponse(req, channel, filename);
};

export const HEAD = async (req: Request, context: RouteContext) => {
  const { channel, filename } = await context.params;

  return getDesktopReleaseResponse(req, channel, filename);
};
