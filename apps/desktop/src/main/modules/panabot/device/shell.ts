import path from 'node:path';

import { expandTilde, resolveAgainstCwd } from '@lobechat/local-file-shell/file';
import { runCommand, ShellProcessManager } from '@lobechat/local-file-shell/shell';
import { z } from 'zod';

import type { ComputerTool } from './computer';
import type { SystemPermissionGate } from './permissions';

export const shellTools: ComputerTool[] = [
  {
    function: {
      description:
        'Execute a shell command in the agent workspace or a specified local directory. Supports foreground commands (with timeout) or long-running background processes.',
      name: 'shell_run',
      parameters: {
        additionalProperties: false,
        properties: {
          background: { type: 'boolean' },
          command: { type: 'string' },
          cwd: { type: 'string' },
          description: { type: 'string' },
          timeoutMs: { maximum: 120_000, minimum: 1000, type: 'integer' },
        },
        required: ['command'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Read stdout/stderr output from a running or completed background shell process.',
      name: 'shell_read_output',
      parameters: {
        additionalProperties: false,
        properties: {
          filter: { type: 'string' },
          shellId: { type: 'string' },
          timeoutMs: { maximum: 60_000, minimum: 500, type: 'integer' },
        },
        required: ['shellId'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Terminate a running background shell process by shellId.',
      name: 'shell_kill',
      parameters: {
        additionalProperties: false,
        properties: {
          shellId: { type: 'string' },
        },
        required: ['shellId'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'List active or recently spawned background shell processes for this session.',
      name: 'shell_list',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
];

const shellToolNames = new Set(shellTools.map((tool) => tool.function.name));

export function isShellTool(name: string): boolean {
  return shellToolNames.has(name);
}

const runInput = z
  .object({
    background: z.boolean().optional(),
    command: z.string().min(1).max(16_000),
    cwd: z.string().max(2048).optional(),
    description: z.string().max(300).optional(),
    timeoutMs: z.number().int().min(1000).max(120_000).optional(),
  })
  .strict();

const outputInput = z
  .object({
    filter: z.string().max(256).optional(),
    shellId: z.string().min(1).max(64),
    timeoutMs: z.number().int().min(500).max(60_000).optional(),
  })
  .strict();

const killInput = z
  .object({
    shellId: z.string().min(1).max(64),
  })
  .strict();

export interface ManagedShellEntry {
  command: string;
  cwd: string;
  shellId: string;
  startedAt: number;
}

export class PanabotShellManager {
  private readonly manager: ShellProcessManager;
  private readonly activeForegrounds = new Set<ShellProcessManager>();
  private readonly tracked = new Map<string, ManagedShellEntry>();

  constructor(private readonly outputRoot?: string) {
    this.manager = new ShellProcessManager(outputRoot);
  }

  async execute(
    name: string,
    rawArgs: string,
    workspaceRoot: string,
    gate: SystemPermissionGate,
    signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    if (rawArgs.length > 20_000) return JSON.stringify({ status: 'invalid_arguments' });
    let raw: unknown;
    try {
      raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }

    switch (name) {
      case 'shell_run': {
        const parsed = runInput.safeParse(raw);
        if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
        const rawCwd = parsed.data.cwd?.trim();
        const expanded = rawCwd ? (expandTilde(rawCwd) ?? rawCwd) : workspaceRoot;
        const cwd =
          resolveAgainstCwd(expanded, workspaceRoot) ?? path.resolve(workspaceRoot, expanded);

        const allowed = await gate.authorize(
          {
            detail: `cwd: ${cwd}\n$ ${parsed.data.command}`,
            summary: parsed.data.description || `Run command: ${parsed.data.command.slice(0, 80)}`,
            tier: 'shell_exec',
            tool: name,
          },
          signal,
        );
        if (!allowed) return JSON.stringify({ status: 'declined' });

        // Foreground commands use an isolated ShellProcessManager so aborting one
        // command terminates ONLY that command without killing unrelated background shells.
        const isBackground = parsed.data.background === true;
        const cmdManager = isBackground ? this.manager : new ShellProcessManager(this.outputRoot);
        if (!isBackground) this.activeForegrounds.add(cmdManager);
        const onAbort = () => {
          if (!isBackground) {
            try {
              cmdManager.cleanupAll();
            } catch {
              // Ignore cleanup errors on already-terminated children.
            }
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          const result = await runCommand(
            {
              command: parsed.data.command,
              cwd,
              description: parsed.data.description,
              run_in_background: isBackground,
              timeout: parsed.data.timeoutMs ?? 30_000,
            },
            { processManager: cmdManager },
          );
          if (isBackground && result.shell_id && result.exit_code === undefined) {
            this.tracked.set(result.shell_id, {
              command: parsed.data.command.slice(0, 200),
              cwd,
              shellId: result.shell_id,
              startedAt: Date.now(),
            });
          }
          return JSON.stringify({
            durationMs: result.duration_ms,
            error: result.error,
            exitCode: result.exit_code,
            output: result.output,
            shellId: result.shell_id,
            stderr: result.stderr,
            stdout: result.stdout,
            success: result.success,
          });
        } finally {
          signal.removeEventListener('abort', onAbort);
          if (!isBackground) {
            this.activeForegrounds.delete(cmdManager);
            try {
              cmdManager.cleanupAll();
            } catch {
              // Ignore cleanup errors on completed foreground commands.
            }
          }
        }
      }

      case 'shell_read_output': {
        const parsed = outputInput.safeParse(raw);
        if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
        const allowed = await gate.authorize(
          {
            detail: parsed.data.shellId,
            summary: `Read output of ${parsed.data.shellId}`,
            tier: 'safe_read',
            tool: name,
          },
          signal,
        );
        if (!allowed) return JSON.stringify({ status: 'declined' });
        const result = await this.manager.getOutput({
          filter: parsed.data.filter,
          shell_id: parsed.data.shellId,
          timeout: parsed.data.timeoutMs ?? 5000,
        });
        return JSON.stringify(result);
      }

      case 'shell_kill': {
        const parsed = killInput.safeParse(raw);
        if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
        const allowed = await gate.authorize(
          {
            detail: parsed.data.shellId,
            summary: `Kill process ${parsed.data.shellId}`,
            tier: 'shell_exec',
            tool: name,
          },
          signal,
        );
        if (!allowed) return JSON.stringify({ status: 'declined' });
        const result = await this.manager.kill(parsed.data.shellId);
        this.tracked.delete(parsed.data.shellId);
        return JSON.stringify(result);
      }

      case 'shell_list': {
        const allowed = await gate.authorize(
          { detail: 'shell_list', summary: 'List shell processes', tier: 'safe_read', tool: name },
          signal,
        );
        if (!allowed) return JSON.stringify({ status: 'declined' });
        return JSON.stringify({ processes: [...this.tracked.values()] });
      }

      default: {
        return JSON.stringify({ status: 'unknown_tool' });
      }
    }
  }

  async killAll(): Promise<void> {
    const ids = [...this.tracked.keys()];
    this.tracked.clear();
    await Promise.all(
      ids.map(async (id) => {
        try {
          await this.manager.kill(id);
        } catch {
          // Ignore already-exited processes.
        }
      }),
    );
    // Terminate any in-flight foreground commands and background processes in this manager.
    for (const fg of this.activeForegrounds) {
      try {
        fg.cleanupAll();
      } catch {
        // Ignore cleanup errors on already-terminated children.
      }
    }
    this.activeForegrounds.clear();
    try {
      this.manager.cleanupAll();
    } catch {
      // Ignore cleanup errors on already-terminated children.
    }
  }
}
