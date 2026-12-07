import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { z } from 'zod';

export type LocalApiEventProvider = 'discord' | 'github' | 'slack' | 'telegram' | 'webhook';

export interface LocalApiHandlers {
  getRun: (
    runId: string,
  ) => Promise<{ id: string; reason: string | null; result: string; status: string } | null>;
  ingestEvent?: (
    provider: LocalApiEventProvider,
    payloadText: string,
  ) => Promise<{ matched: number; runIds: string[] }>;
  listBots: () => Promise<Array<{ id: string; model: string; name: string }>>;
  startRun: (input: { botId: string; prompt: string }) => Promise<{ id: string }>;
}

const allowedEventProviders = new Set<LocalApiEventProvider>([
  'discord',
  'github',
  'slack',
  'telegram',
  'webhook',
]);

const runRequestSchema = z
  .object({
    botId: z.string().uuid(),
    prompt: z.string().trim().min(1).max(32_000),
    timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    wait: z.boolean().optional(),
  })
  .strict();

function readJsonBody(req: IncomingMessage, maxBytes = 64_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

/**
 * Loopback-only (127.0.0.1) Bearer-authenticated local automation API
 * enabling CLI & scripts to enqueue PanaBot runs and optionally wait for results.
 */
export class PanabotLocalApi {
  readonly token = randomBytes(24).toString('hex');
  private server?: Server;
  private boundPort = 0;
  private stopped = false;

  constructor(private readonly handlers: LocalApiHandlers) {}

  get port(): number {
    return this.boundPort;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.boundPort}`;
  }

  private authorized(req: IncomingMessage): boolean {
    const header = req.headers.authorization ?? '';
    const expected = Buffer.from(`Bearer ${this.token}`);
    const actual = Buffer.from(header);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  async start(port = 0): Promise<{ port: number; token: string }> {
    if (this.server) return { port: this.boundPort, token: this.token };
    this.stopped = false;
    this.server = createServer(async (req, res) => {
      if (!this.authorized(req)) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        let url: URL;
        try {
          url = new URL(req.url ?? '/', 'http://127.0.0.1');
        } catch {
          sendJson(res, 400, { error: 'Malformed URL' });
          return;
        }
        if (req.method === 'GET' && url.pathname === '/v1/bots') {
          sendJson(res, 200, { bots: await this.handlers.listBots() });
          return;
        }
        if (req.method === 'GET' && url.pathname.startsWith('/v1/runs/')) {
          const id = url.pathname.slice('/v1/runs/'.length);
          const run = await this.handlers.getRun(id);
          if (!run) {
            sendJson(res, 404, { error: 'Run not found' });
            return;
          }
          sendJson(res, 200, { run });
          return;
        }
        if (req.method === 'POST' && url.pathname.startsWith('/v1/events/')) {
          const provider = url.pathname.slice('/v1/events/'.length) as LocalApiEventProvider;
          if (!allowedEventProviders.has(provider) || !this.handlers.ingestEvent) {
            sendJson(res, 404, { error: 'Unknown event provider' });
            return;
          }
          const body = await readJsonBody(req);
          const payloadText = typeof body === 'string' ? body : JSON.stringify(body);
          const result = await this.handlers.ingestEvent(provider, payloadText.slice(0, 32_000));
          sendJson(res, 200, result);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/v1/runs') {
          const parsed = runRequestSchema.safeParse(await readJsonBody(req));
          if (!parsed.success) {
            sendJson(res, 400, { error: 'Invalid input' });
            return;
          }
          const created = await this.handlers.startRun({
            botId: parsed.data.botId,
            prompt: parsed.data.prompt,
          });
          if (!parsed.data.wait) {
            sendJson(res, 202, { id: created.id, status: 'queued' });
            return;
          }
          let disconnected = false;
          const onClose = () => {
            disconnected = true;
          };
          req.once('close', onClose);
          res.once('close', onClose);
          try {
            const deadline = Date.now() + (parsed.data.timeoutMs ?? 60_000);
            while (Date.now() < deadline && !disconnected && !this.stopped) {
              const run = await this.handlers.getRun(created.id);
              if (
                run &&
                ['cancelled', 'failed', 'needs_review', 'succeeded'].includes(run.status)
              ) {
                sendJson(res, 200, { run });
                return;
              }
              await new Promise((r) => setTimeout(r, 150));
            }
            if (!disconnected && !this.stopped) {
              sendJson(res, 202, { id: created.id, status: 'timeout_pending' });
            }
          } finally {
            req.off('close', onClose);
            res.off('close', onClose);
          }
          return;
        }
        sendJson(res, 404, { error: 'Not found' });
      } catch (error) {
        if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') {
          sendJson(res, 413, { error: 'Payload too large' });
          return;
        }
        if (error instanceof Error && error.message === 'INVALID_JSON') {
          sendJson(res, 400, { error: 'Invalid JSON' });
          return;
        }
        sendJson(res, 500, { error: error instanceof Error ? error.message : 'Internal error' });
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(port, '127.0.0.1', resolve);
    });
    const addr = this.server.address();
    this.boundPort = typeof addr === 'object' && addr ? addr.port : port;
    return { port: this.boundPort, token: this.token };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (!this.server) return;
    const s = this.server;
    this.server = undefined;
    this.boundPort = 0;
    s.closeAllConnections?.();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
}
