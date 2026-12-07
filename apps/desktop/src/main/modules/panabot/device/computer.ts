import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { z } from 'zod';

import type { PanabotScope } from '~common/panabot/contracts';

export const guiTools = new Set([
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

export interface DesktopControlDiagnostics {
  details: string;
  displayServer: 'wayland' | 'wayland-xwayland' | 'windows' | 'x11' | 'unsupported';
  ok: boolean;
  supported: boolean;
}

export async function diagnoseDesktopControl(
  resourcesPath = process.resourcesPath,
): Promise<DesktopControlDiagnostics> {
  const supported = supportsDesktopControl();
  const windows = process.platform === 'win32';
  const wayland = Boolean(process.env.WAYLAND_DISPLAY);
  const x11 = Boolean(process.env.DISPLAY);
  const displayServer: DesktopControlDiagnostics['displayServer'] = windows
    ? 'windows'
    : wayland && x11
      ? 'wayland-xwayland'
      : wayland
        ? 'wayland'
        : x11
          ? 'x11'
          : 'unsupported';
  if (!supported) {
    return {
      details: 'Desktop control is not supported on this host.',
      displayServer,
      ok: false,
      supported,
    };
  }
  const bin = path.join(
    resourcesPath,
    'panabot-computer',
    windows ? 'cua-driver.exe' : 'cua-driver',
  );
  try {
    const { stdout, stderr } = await promisify(execFile)(bin, ['doctor'], {
      env: {
        ...process.env,
        CUA_DRIVER_RS_ENABLE_WAYLAND: wayland ? '1' : '0',
        CUA_DRIVER_RS_TELEMETRY_ENABLED: '0',
        CUA_DRIVER_RS_UPDATE_CHECK: '0',
      },
      timeout: 8000,
    });
    const combined = `${stdout}\n${stderr}`.trim();
    return {
      details: combined.slice(0, 4000),
      displayServer,
      ok: !combined.includes('[fail]') && !combined.includes('[err'),
      supported,
    };
  } catch (error) {
    return {
      details: error instanceof Error ? error.message : String(error),
      displayServer,
      ok: false,
      supported,
    };
  }
}

export function supportsDesktopControl(
  platform = process.platform,
  arch = process.arch,
  env = process.env,
) {
  return (
    (platform === 'win32' && arch === 'x64') ||
    (platform === 'linux' &&
      (arch === 'x64' || arch === 'arm64') &&
      Boolean(env.DISPLAY || env.WAYLAND_DISPLAY))
  );
}

export function desktopToolsFromDriver(list: unknown, foreground = false): ComputerTool[] {
  const { tools } = z.object({ tools: z.array(z.unknown()) }).parse(list);
  const exposed = tools.flatMap((item) => {
    const parsed = toolSchema.safeParse(item);
    if (!parsed.success || !guiTools.has(parsed.data.name)) return [];
    const { name, description, input_schema } = parsed.data;
    const properties = { ...input_schema.properties };
    delete properties.session;
    delete properties.screenshot_out_file;
    if (foreground) delete properties.delivery_mode;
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

// One private daemon per explicit grant. Its socket, session and lifetime are never
// shared with another bot, workspace or installation of the CLI.
export class DesktopComputerSession implements ComputerSession {
  private readonly sessionId = randomUUID();
  private readonly abort = new AbortController();
  readonly signal = this.abort.signal;
  readonly enabledAt = Date.now();
  tools: ComputerTool[] = [];
  private child?: ChildProcess;
  private endpoint?: string;
  private foregroundTools = new Set<string>();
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
    if (!supportsDesktopControl()) throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    const windows = process.platform === 'win32';
    const wayland =
      !windows &&
      !!process.env.WAYLAND_DISPLAY &&
      (process.env.XDG_SESSION_TYPE === 'wayland' || !process.env.DISPLAY);
    const socketDir = windows ? undefined : await mkdtemp(path.join(tmpdir(), 'panabot-cua-'));
    const cleanup = () => {
      if (socketDir) void rm(socketDir, { force: true, recursive: true }).catch(() => {});
    };
    if (this.signal.aborted) {
      cleanup();
      this.signal.throwIfAborted();
    }
    this.endpoint = socketDir
      ? path.join(socketDir, 'driver.sock')
      : '\\\\.\\pipe\\panachat-cua-' + randomUUID();
    const bin = path.join(
      process.resourcesPath,
      'panabot-computer',
      windows ? 'cua-driver.exe' : 'cua-driver',
    );
    this.child = spawn(bin, ['serve', '--socket', this.endpoint], {
      cwd: path.dirname(bin),
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        USERPROFILE: process.env.USERPROFILE,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        APPDATA: process.env.APPDATA,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        ...(!windows && {
          DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
          DISPLAY: process.env.DISPLAY,
          HOME: process.env.HOME,
          WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
          XAUTHORITY: process.env.XAUTHORITY,
          XDG_CURRENT_DESKTOP: process.env.XDG_CURRENT_DESKTOP,
          XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
          XDG_SESSION_TYPE: process.env.XDG_SESSION_TYPE,
          CUA_DRIVER_RS_ENABLE_WAYLAND: wayland ? '1' : '0',
        }),
        CUA_DRIVER_EMBEDDED: '1',
        CUA_DRIVER_PARENT_LIVENESS_STDIN: '1',
        CUA_DRIVER_RS_TELEMETRY_ENABLED: '0',
        CUA_DRIVER_RS_UPDATE_CHECK: '0',
      },
    });
    this.child.once('error', () => {
      this.stop();
      cleanup();
    });
    this.child.once('close', () => {
      this.stop();
      cleanup();
    });
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(15000)]);
    for (;;) {
      try {
        const list = await this.request({ method: 'list' }, signal);
        // On X11 background input can leave an extra keyboard attached to the
        // display. Always use foreground input on the user's desktop.
        const foreground = !windows && !wayland;
        if (foreground) {
          const { tools } = z.object({ tools: z.array(z.unknown()) }).parse(list);
          for (const value of tools) {
            const tool = toolSchema.safeParse(value);
            if (tool.success && Object.hasOwn(tool.data.input_schema.properties, 'delivery_mode'))
              this.foregroundTools.add('desktop_' + tool.data.name);
          }
        }
        this.tools = desktopToolsFromDriver(list, foreground);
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
    const endpoint = this.endpoint;
    if (!endpoint) throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    return new Promise((resolve, reject) => {
      const socket = createConnection(endpoint);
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
      {
        method: 'call',
        name: name.slice('desktop_'.length),
        args: this.foregroundTools.has(name) ? { ...input, delivery_mode: 'foreground' } : input,
      },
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
