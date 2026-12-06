import { constants, randomBytes } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { connect, createServer, type TLSSocket } from 'node:tls';

import { z } from 'zod';

import type { PanabotScope } from '~common/panabot/contracts';

import { type ComputerSession, type ComputerTool, guiTools } from './computer';

const transport = {
  ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
  maxVersion: 'TLSv1.2',
  minVersion: 'TLSv1.2',
  secureOptions: constants.SSL_OP_NO_TICKET,
} as const;

const identity = 'panabot-assistance-v1';
const failure = () => new Error('PANABOT_COMPUTER_CLOSED');
const permitted = (name: string) => name.startsWith('desktop_') && guiTools.has(name.slice(8));
const requestSchema = z
  .object({ args: z.string().max(16_000), name: z.string().refine(permitted) })
  .strict();
const toolsSchema = z
  .array(
    z.object({
      function: z.object({
        description: z.string().max(3000),
        name: z.string().refine(permitted),
        parameters: z.record(z.string(), z.unknown()),
      }),
      type: z.literal('function'),
    }),
  )
  .max(25);
const outcomeSchema = z.object({
  image: z
    .string()
    .max(4_000_100)
    .regex(/^data:image\/(?:png|jpeg|webp);base64,[\w+/=]+$/u)
    .optional(),
  text: z.string().max(24_000),
});

function localAddress(address: string): boolean {
  return isIPv4(address) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|127\.)/u.test(address);
}

export function hostAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? [])
      .filter((n) => !n.internal && n.family === 'IPv4' && localAddress(n.address))
      .map((n) => n.address),
  );
}

export function parseInvite(code: string) {
  const match = /^panabot:\/\/([0-9.]+):(\d{1,5})\/([a-f\d]{64})$/u.exec(code.trim());
  if (!match || !localAddress(match[1]!) || +match[2]! < 1 || +match[2]! > 65_535) {
    throw new Error('PANABOT_INVALID_INPUT');
  }
  return { host: match[1]!, key: Buffer.from(match[3]!, 'hex'), port: Number(match[2]!) };
}

// Only one bounded message may be outstanding. A second unsolicited frame closes the channel.
function frames(socket: TLSSocket, limit: number, onFrame: (value: unknown) => Promise<void>) {
  let chunks: Buffer[] = [];
  let length = 0;
  let processing = false;
  socket.on('data', (chunk: Buffer) => {
    if (processing || length + chunk.length > limit) {
      socket.destroy();
      return;
    }
    length += chunk.length;
    chunks.push(chunk);
    const end = chunk.indexOf(10);
    if (end < 0) return;
    if (end !== chunk.length - 1) {
      socket.destroy();
      return;
    }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
      chunks = [];
      length = 0;
      processing = true;
      void onFrame(value)
        .catch(() => socket.destroy())
        .finally(() => {
          processing = false;
        });
    } catch {
      socket.destroy();
    }
  });
}

function writeFrame(socket: TLSSocket, value: unknown) {
  if (socket.destroyed || !socket.writable) throw failure();
  socket.write(JSON.stringify(value) + '\n');
}

export async function hostRemote(
  address: string,
  approve: (
    peer: string,
    signal: AbortSignal,
  ) => Promise<(ComputerSession & { stop: () => void }) | undefined>,
) {
  if (!localAddress(address)) throw new Error('PANABOT_INVALID_INPUT');
  const key = randomBytes(32);
  const lifetime = new AbortController();
  let peer: TLSSocket | undefined;
  let driver: (ComputerSession & { stop: () => void }) | undefined;
  let claimed = false;

  const stop = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    clearTimeout(expiry);
    key.fill(0);
    server.close();
    peer?.destroy();
    driver?.stop();
  };

  const server = createServer(
    {
      ...transport,
      handshakeTimeout: 5000,
      pskCallback: (_socket, name) => (!claimed && name === identity ? key : null),
    },
    (socket) => {
      if (claimed || lifetime.signal.aborted) {
        socket.destroy();
        return;
      }
      claimed = true;
      peer = socket;
      server.close();
      clearTimeout(expiry);
      socket.on('error', stop);
      socket.once('close', stop);

      frames(socket, 32_768, async (value) => {
        if (!driver) throw failure();
        const call = requestSchema.parse(value);
        const result = await driver.call(call.name, call.args, lifetime.signal);
        lifetime.signal.throwIfAborted();
        writeFrame(socket, outcomeSchema.parse(result));
      });

      const consentTimer = setTimeout(stop, 90_000);
      void approve(socket.remoteAddress ?? '', lifetime.signal)
        .then((session) => {
          if (!session || lifetime.signal.aborted) {
            session?.stop();
            stop();
            return;
          }
          driver = session;
          session.signal.addEventListener('abort', stop, { once: true });
          if (session.signal.aborted) {
            stop();
            return;
          }
          writeFrame(socket, {
            tools: session.tools.filter((tool) => permitted(tool.function.name)),
          });
        })
        .catch(stop)
        .finally(() => clearTimeout(consentTimer));
    },
  );

  server.maxConnections = 6;
  const expiry = setTimeout(stop, 5 * 60_000);
  expiry.unref();

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, address, resolve);
    });
  } catch (error) {
    stop();
    throw error;
  }

  server.on('error', stop);
  const location = server.address();
  if (!location || typeof location === 'string') {
    stop();
    throw failure();
  }

  return {
    code: `panabot://${address}:${location.port}/${key.toString('hex')}`,
    signal: lifetime.signal,
    stop,
  };
}

export class RemoteComputerSession implements ComputerSession {
  readonly enabledAt = Date.now();
  readonly remote = true;
  private readonly lifetime = new AbortController();
  readonly signal = this.lifetime.signal;
  tools: ComputerTool[] = [];
  private socket?: TLSSocket;
  private receive?: (value: unknown) => void;

  constructor(
    readonly scope: PanabotScope,
    readonly botId: string,
    private code: string,
  ) {}

  matches(scope: PanabotScope, botId: string): boolean {
    return (
      !this.signal.aborted &&
      scope.ownerKey === this.scope.ownerKey &&
      scope.organizationId === this.scope.organizationId &&
      botId === this.botId
    );
  }

  async start(): Promise<void> {
    const { host, key, port } = parseInvite(this.code);
    this.code = '';
    const socket = connect({
      ...transport,
      host,
      port,
      pskCallback: () => ({ identity, psk: key }),
      rejectUnauthorized: false,
    });
    this.socket = socket;
    socket.once('error', () => this.stop());
    socket.once('close', () => this.stop());
    frames(socket, 5_000_000, async (value) => {
      if (!this.receive) throw failure();
      this.receive(value);
    });
    try {
      const hello = await this.wait(undefined, AbortSignal.timeout(95_000));
      this.tools = z.object({ tools: toolsSchema }).parse(hello).tools as ComputerTool[];
      if (!this.tools.length) throw failure();
    } catch (error) {
      this.stop();
      throw error;
    } finally {
      key.fill(0);
    }
  }

  private wait(send: unknown, caller: AbortSignal): Promise<unknown> {
    const signal = AbortSignal.any([this.signal, caller]);
    signal.throwIfAborted();
    if (!this.socket || this.receive) throw failure();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.receive = undefined;
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        this.stop();
        reject(new Error('PANABOT_COMPUTER_STOPPED'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.receive = (value) => {
        cleanup();
        resolve(value);
      };
      if (send !== undefined) {
        try {
          writeFrame(this.socket!, send);
        } catch (error) {
          cleanup();
          reject(error);
        }
      }
    });
  }

  async call(name: string, args: string, caller: AbortSignal) {
    if (!this.tools.some((tool) => tool.function.name === name) || args.length > 16_000) {
      throw new Error('PANABOT_TOOL_INPUT');
    }
    const raw = await this.wait(
      { args, name },
      AbortSignal.any([caller, AbortSignal.timeout(25_000)]),
    );
    return outcomeSchema.parse(raw);
  }

  stop(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort(new Error('PANABOT_COMPUTER_STOPPED'));
    this.socket?.destroy();
  }
}
