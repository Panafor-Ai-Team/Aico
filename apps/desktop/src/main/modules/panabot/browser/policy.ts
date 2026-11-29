import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

import { z } from 'zod';

import type { PanabotBrowserTarget, PanabotViewport } from '~common/panabot/browser';

export function browserPartition(target: PanabotBrowserTarget): string {
  const { organizationId, ownerKey } = target.scope;
  const digest = createHash('sha256')
    .update(JSON.stringify([ownerKey, organizationId, target.botId]))
    .digest('hex');
  return `persist:panabot-browser-${digest}`;
}

// The guest visits user-entered web addresses. Local services and app/file handlers
// have their own access boundary and must not acquire a browser entry point here.
export function browserAddress(value: unknown): URL {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('PANABOT_BROWSER_URL');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('PANABOT_BROWSER_URL');
  }
  const host = url.hostname.replace(/\.$/u, '').toLowerCase();
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isIP(host.replaceAll(/^\[|\]$/gu, ''))
  )
    throw new Error('PANABOT_BROWSER_URL');
  return url;
}

export function canVisit(value: string): boolean {
  try {
    browserAddress(value);
    return true;
  } catch {
    return false;
  }
}

const bounds = z
  .object({
    height: z.number().finite().positive().max(32_768),
    width: z.number().finite().positive().max(32_768),
    x: z.number().finite().nonnegative().max(32_768),
    y: z.number().finite().nonnegative().max(32_768),
  })
  .strict();

export function checkedViewport(value: unknown, size: number[], zoom = 1): PanabotViewport | null {
  if (value === null) return null;
  const parsed = bounds.safeParse(value);
  if (!parsed.success) throw new Error('PANABOT_BROWSER_BOUNDS');
  const height = Math.floor(parsed.data.height * zoom);
  const width = Math.floor(parsed.data.width * zoom);
  const x = Math.round(parsed.data.x * zoom);
  const y = Math.round(parsed.data.y * zoom);
  if (width < 1 || height < 1 || x + width > size[0] || y + height > size[1]) return null;
  return { height, width, x, y };
}
