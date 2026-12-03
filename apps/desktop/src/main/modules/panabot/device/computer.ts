import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { z } from 'zod';

import type { PanabotScope } from '~common/panabot/contracts';

const guiTools = new Set([
  'list_windows',
  'get_window_state',
  'get_desktop_state',
  'get_screen_size',
  'bring_to_front',
  'click',
  'double_click',
  'right_click',
  'move_cursor',
  'drag',
  'scroll',
  'type_text',
  'press_key',
  'set_value',
]);
const toolSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  input_schema: z.object({ properties: z.record(z.string(), z.unknown()) }).passthrough(),
});
export interface ComputerTool {
  function: { name: string; description: string; parameters: Record<string, unknown> };
  type: string;
}
export interface ComputerSession {
  call: (
    name: string,
    args: string,
    signal: AbortSignal,
  ) => Promise<{ text: string; image?: string }>;
  signal: AbortSignal;
  tools: ComputerTool[];
}

export function desktopToolsFromDriver(list: unknown): ComputerTool[] {
  const { tools } = z.object({ tools: z.array(z.unknown()) }).parse(list);
  const exposed = tools.flatMap((item) => {
    const parsed = toolSchema.safeParse(item);
    if (!parsed.success || !guiTools.has(parsed.data.name)) return [];
    const { name, description, input_schema } = parsed.data;
    const properties = { ...input_schema.properties };
    delete properties.session;
    delete properties.screenshot_out_file;
    return [
      {
        type: 'function',
        function: {
          name: 'desktop_' + name,
          description: description || name,
          parameters: { ...input_schema, properties },
        },
      },
    ];
  });
  for (const name of ['list_windows', 'get_window_state', 'click', 'type_text']) {
    if (!exposed.some((tool) => tool.function.name === 'desktop_' + name))
      throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
  }
  return exposed;
}

// One private daemon per explicit grant. Its pipe, session and lifetime are never
// shared with another bot, workspace or installation of the CLI.
export class WindowsComputerSession implements ComputerSession {
  private readonly pipe = '\\\\.\\pipe\\panachat-cua-' + randomUUID();
  private readonly sessionId = randomUUID();
  private readonly abort = new AbortController();
  readonly signal = this.abort.signal;
  readonly enabledAt = Date.now();
  tools: ComputerTool[] = [];
  private child?: ChildProcess;
  constructor(
    readonly scope: PanabotScope,
    readonly botId: string,
  ) {}

  matches(scope: PanabotScope, botId: string) {
    return (
      !this.signal.aborted &&
      this.scope.ownerKey === scope.ownerKey &&
      this.scope.organizationId === scope.organizationId &&
      this.botId === botId
    );
  }

  async start() {
    if (process.platform !== 'win32' || process.arch !== 'x64')
      throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    const bin = path.join(process.resourcesPath, 'panabot-computer', 'cua-driver.exe');
    this.child = spawn(bin, ['serve', '--socket', this.pipe], {
      cwd: path.dirname(bin),
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      env: {
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        USERPROFILE: process.env.USERPROFILE,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        APPDATA: process.env.APPDATA,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        CUA_DRIVER_EMBEDDED: '1',
        CUA_DRIVER_PARENT_LIVENESS_STDIN: '1',
        CUA_DRIVER_RS_TELEMETRY_ENABLED: '0',
        CUA_DRIVER_RS_UPDATE_CHECK: '0',
      },
    });
    this.child.once('error', () => this.stop());
    this.child.once('exit', () => this.stop());
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(15000)]);
    for (;;) {
      try {
        const list = await this.request({ method: 'list' }, signal);
        this.tools = desktopToolsFromDriver(list);
        return;
      } catch (error) {
        if (
          !['ENOENT', 'ECONNREFUSED', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')
        )
          throw error;
        await delay(90, undefined, { signal });
      }
    }
  }

  stop() {
    if (this.signal.aborted) return;
    this.abort.abort(new Error('PANABOT_COMPUTER_STOPPED'));
    this.child?.stdin?.destroy();
    this.child?.kill();
  }

  private request(body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const socket = createConnection(this.pipe);
      const abort = () => socket.destroy(new Error('PANABOT_COMPUTER_STOPPED'));
      signal.addEventListener('abort', abort, { once: true });
      socket.once('connect', () =>
        socket.write(
          JSON.stringify({ ...body, session_id: this.sessionId, client_kind: 'cli' }) + '\n',
        ),
      );
      const chunks: Buffer[] = [];
      let size = 0;
      socket.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 12 * 1024 * 1024) return socket.destroy(new Error('PANABOT_COMPUTER_OUTPUT'));
        chunks.push(chunk);
        if (!chunk.includes(10)) return;
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString('utf8').split('\n', 1)[0]);
          if (!reply.ok) throw new Error('PANABOT_COMPUTER_ACTION');
          resolve(reply.result);
        } catch (error) {
          reject(error);
        }
        socket.destroy();
      });
      socket.once('error', reject);
      socket.once('close', () => {
        signal.removeEventListener('abort', abort);
        reject(new Error('PANABOT_COMPUTER_CLOSED'));
      });
    });
  }

  async call(name: string, args: string, caller: AbortSignal) {
    if (!this.tools.some((tool) => tool.function.name === name) || args.length > 16000)
      throw new Error('PANABOT_TOOL_INPUT');
    const signal = AbortSignal.any([this.signal, caller, AbortSignal.timeout(20000)]);
    const input = z.record(z.string(), z.unknown()).parse(JSON.parse(args));
    if (
      Object.keys(input).some(
        (key) => key.startsWith('_') || key === 'session' || key === 'screenshot_out_file',
      )
    )
      throw new Error('PANABOT_TOOL_INPUT');
    const result = await this.request(
      { method: 'call', name: name.slice('desktop_'.length), args: input },
      signal,
    );
    signal.throwIfAborted();
    const data = z
      .object({
        content: z
          .array(
            z.object({
              type: z.string(),
              text: z.string().optional(),
              mimeType: z.string().optional(),
              data: z.string().optional(),
            }),
          )
          .optional(),
        structuredContent: z.unknown().optional(),
        isError: z.boolean().optional(),
      })
      .parse(result);
    const content = data.content ?? [];
    const text = JSON.stringify(
      {
        ok: !data.isError,
        data: data.structuredContent,
        text: content.filter((item) => item.type === 'text').map((item) => item.text),
      },
      (_key, value) =>
        typeof value === 'string' && value.length > 1024 && /^[A-Z0-9+/=]+$/i.test(value)
          ? '[binary]'
          : value,
    ).slice(0, 24000);
    const image = content.find(
      (item) =>
        item.type === 'image' &&
        ['image/png', 'image/jpeg', 'image/webp'].includes(item.mimeType ?? '') &&
        item.data &&
        item.data.length <= 4_000_000,
    );
    return { text, ...(image && { image: 'data:' + image.mimeType + ';base64,' + image.data }) };
  }
}
