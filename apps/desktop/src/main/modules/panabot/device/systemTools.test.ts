import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ComputerSession } from './computer';
import { ensureBotWorkspace, executeFilesystemTool } from './filesystem';
import { isPathInside, type SessionPermissionLevel, SystemPermissionGate } from './permissions';
import { hostRemote, parseInvite, RemoteComputerSession } from './remote';
import { PanabotShellManager } from './shell';

let root: string;
let workspace: string;
let external: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'panabot-systools-'));
  workspace = await ensureBotWorkspace(root, 'bot-alpha');
  external = path.join(root, 'outside');
  await mkdir(external, { recursive: true });
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('Phase 1: Tiered permissions, filesystem, shell, and remote control', () => {
  it('enforces realpath containment and tiered permission approvals', async () => {
    const link = path.join(workspace, 'escape-link');
    await symlink(external, link);
    expect(isPathInside(path.join(workspace, 'notes.md'), workspace)).toBe(true);
    expect(isPathInside(path.join(link, 'secret.txt'), workspace)).toBe(false);
    expect(isPathInside(path.join(workspace, '..', 'outside', 'a.txt'), workspace)).toBe(false);

    let level: SessionPermissionLevel = 'read_and_workspace';
    const approve = vi.fn(async () => false);
    const gate = new SystemPermissionGate(() => level, approve);
    const signal = new AbortController().signal;

    // Tier 1 allowed without prompting
    await expect(
      gate.authorize(
        { detail: workspace, summary: 'read', tier: 'safe_read', tool: 'fs_read_file' },
        signal,
      ),
    ).resolves.toBe(true);
    await expect(
      gate.authorize(
        { detail: workspace, summary: 'write', tier: 'workspace_write', tool: 'fs_write_file' },
        signal,
      ),
    ).resolves.toBe(true);
    expect(approve).not.toHaveBeenCalled();

    // Tier 2 prompts and respects denial
    await expect(
      gate.authorize(
        {
          detail: external,
          summary: 'write outside',
          tier: 'sensitive_write',
          tool: 'fs_write_file',
        },
        signal,
      ),
    ).resolves.toBe(false);
    expect(approve).toHaveBeenCalledOnce();

    // Full control allows Tier 2 directly
    level = 'full_control';
    await expect(
      gate.authorize(
        { detail: 'echo hi', summary: 'shell', tier: 'shell_exec', tool: 'shell_run' },
        signal,
      ),
    ).resolves.toBe(true);
    expect(approve).toHaveBeenCalledOnce();
  });

  it('executes real general filesystem tools across arbitrary directories with tiered consent', async () => {
    await writeFile(path.join(external, 'hello.txt'), 'line1\nline2\nline3\n');
    const approve = vi.fn(async () => false);
    const gate = new SystemPermissionGate(() => 'read_and_workspace', approve);
    const signal = new AbortController().signal;

    // List external directory (Tier 1 safe read)
    const listed = JSON.parse(
      await executeFilesystemTool(
        'fs_list_dir',
        JSON.stringify({ path: external }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(listed.entries.map((e: { name: string }) => e.name)).toContain('hello.txt');

    // Read external file with line range
    const readRes = JSON.parse(
      await executeFilesystemTool(
        'fs_read_file',
        JSON.stringify({ endLine: 2, path: path.join(external, 'hello.txt'), startLine: 1 }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(readRes.content).toContain('line1');

    // Write & edit inside bot workspace without prompting
    const wsFile = path.join(workspace, 'plan.md');
    const written = JSON.parse(
      await executeFilesystemTool(
        'fs_write_file',
        JSON.stringify({ content: 'hello world\n', path: wsFile }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(written.status).toBe('written');

    const edited = JSON.parse(
      await executeFilesystemTool(
        'fs_edit_file',
        JSON.stringify({ newText: 'hello panabot', oldText: 'hello world', path: wsFile }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(edited.success).toBe(true);
    expect(await readFile(wsFile, 'utf8')).toBe('hello panabot\n');

    // Glob inside workspace
    const globbed = JSON.parse(
      await executeFilesystemTool(
        'fs_glob',
        JSON.stringify({ pattern: '*.md' }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(globbed.files).toContain('plan.md');

    // Writing outside workspace requires Tier 2 approval (declined here)
    const deniedWrite = JSON.parse(
      await executeFilesystemTool(
        'fs_write_file',
        JSON.stringify({ content: 'nope', path: path.join(external, 'blocked.txt') }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(deniedWrite.status).toBe('declined');
    expect(approve).toHaveBeenCalledOnce();

    // Deleting inside workspace succeeds
    const deleted = JSON.parse(
      await executeFilesystemTool(
        'fs_delete_file',
        JSON.stringify({ path: wsFile }),
        workspace,
        gate,
        signal,
      ),
    );
    expect(deleted.status).toBe('deleted');
  });

  it('runs foreground and background shell commands and kills all on teardown', async () => {
    const shell = new PanabotShellManager(path.join(root, 'shell-logs'));
    const gate = new SystemPermissionGate(
      () => 'full_control',
      async () => true,
    );
    const signal = new AbortController().signal;

    try {
      const fg = JSON.parse(
        await shell.execute(
          'shell_run',
          JSON.stringify({ command: 'echo PANABOT_SHELL_OK' }),
          workspace,
          gate,
          signal,
        ),
      );
      expect(fg.success).toBe(true);
      expect(fg.exitCode).toBe(0);
      expect(fg.stdout).toContain('PANABOT_SHELL_OK');

      const bg = JSON.parse(
        await shell.execute(
          'shell_run',
          JSON.stringify({ background: true, command: 'sleep 10' }),
          workspace,
          gate,
          signal,
        ),
      );
      expect(bg.success).toBe(true);
      expect(bg.shellId).toBeTruthy();

      const listed = JSON.parse(await shell.execute('shell_list', '{}', workspace, gate, signal));
      expect(listed.processes).toHaveLength(1);

      const killed = JSON.parse(
        await shell.execute(
          'shell_kill',
          JSON.stringify({ shellId: bg.shellId }),
          workspace,
          gate,
          signal,
        ),
      );
      expect(killed.success).toBe(true);
    } finally {
      await shell.killAll();
    }
  });

  it('establishes an encrypted TLS-PSK remote desktop session with host consent', async () => {
    const scope = { organizationId: null, ownerKey: 'owner-1' };
    const hostAbort = new AbortController();
    const mockHostSession: ComputerSession & { stop: () => void } = {
      call: vi.fn(async (name, args) => ({ text: `remote:${name}:${args}` })),
      signal: hostAbort.signal,
      stop: () => hostAbort.abort(),
      tools: [
        {
          function: { description: 'List windows', name: 'desktop_list_windows', parameters: {} },
          type: 'function',
        },
      ],
    };

    const hosted = await hostRemote('127.0.0.1', async () => mockHostSession);
    expect(() => parseInvite(hosted.code)).not.toThrow();
    const client = new RemoteComputerSession(scope, 'bot-1', hosted.code);
    try {
      await client.start();
      expect(client.tools.map((t) => t.function.name)).toEqual(['desktop_list_windows']);
      const result = await client.call('desktop_list_windows', '{}', new AbortController().signal);
      expect(result.text).toBe('remote:desktop_list_windows:{}');
    } finally {
      client.stop();
      hosted.stop();
    }
  });
});
