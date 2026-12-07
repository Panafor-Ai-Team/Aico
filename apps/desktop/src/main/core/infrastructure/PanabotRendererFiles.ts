import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { tryGetMimeType } from '@lobechat/utils/mimeType';

import type { RendererFallbackStrategy } from './RendererProtocolManager';

const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "frame-src 'self'",
  'frame-ancestors app://renderer',
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "worker-src 'none'",
].join('; ');

const visualHostPolicy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  'frame-ancestors app://panabot',
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "worker-src 'none'",
].join('; ');

const VISUAL_HOST_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent;color:#e5e7eb;font-family:system-ui,sans-serif}</style></head><body><script>window.addEventListener('message',function(e){if(!e.data||e.data.type!=='panabot:visual'||typeof e.data.html!=='string')return;document.open();document.write(e.data.html);document.close();});window.parent.postMessage({type:'panabot:visual-ready'},'*');</script></body></html>`;

export function isPanabotRendererUrl(value?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'app:' && url.host === 'panabot' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export class PanabotRendererFiles implements RendererFallbackStrategy {
  constructor(private readonly directory: string) {}

  async handle(request: Request, url: URL) {
    const headers = new Headers({
      'Content-Security-Policy': policy,
      'Permissions-Policy':
        'camera=(), microphone=(), display-capture=(), geolocation=(), usb=(), hid=(), serial=(), clipboard-read=(), clipboard-write=()',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      headers.set('Allow', 'GET, HEAD');
      return new Response(null, { headers, status: 405 });
    }
    if (url.pathname === '/visual-host.html') {
      headers.set('Content-Security-Policy', visualHostPolicy);
      headers.set('Content-Type', 'text/html; charset=utf-8');
      const body = Buffer.from(VISUAL_HOST_HTML, 'utf8');
      headers.set('Content-Length', String(body.byteLength));
      return new Response(request.method === 'HEAD' ? null : body, { headers });
    }
    const file =
      url.pathname === '/' || url.pathname === '/index.html' ? 'index.html' : url.pathname.slice(1);
    if (
      file !== 'index.html' &&
      !/^assets\/(?:[\w-]+\/)*[\w.-]+\.(?:css|js|woff2?|ttf|otf|svg|avif|png|jpe?g|gif|ico|webp|json)$/i.test(
        file,
      )
    )
      return new Response(null, { headers, status: 404 });
    try {
      const base = await realpath(this.directory);
      const target = await realpath(path.resolve(base, file));
      if (!target.startsWith(base + path.sep)) return new Response(null, { headers, status: 404 });
      const info = await stat(target);
      if (!info.isFile()) return new Response(null, { headers, status: 404 });
      headers.set('Content-Type', tryGetMimeType(file) ?? 'application/octet-stream');
      headers.set('Content-Length', String(info.size));
      return new Response(request.method === 'HEAD' ? null : await readFile(target), { headers });
    } catch {
      return new Response(null, { headers, status: 404 });
    }
  }
}
