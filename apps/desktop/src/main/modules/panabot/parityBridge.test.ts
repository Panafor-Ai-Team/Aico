// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SessionPermissionLevel } from './device/permissions';
import { PanabotFiles } from './files';
import { collectParityState, type ParityControllerDeps, runParityAction } from './parityBridge';
import { PanabotRepository } from './repository';
import type { Workspace } from './runtime';

vi.mock('electron', () => ({
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  safeStorage: {
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc:/u, ''),
    encryptString: (str: string) => Buffer.from(`enc:${str}`, 'utf8'),
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => true,
  },
  shell: { openExternal: vi.fn(async () => {}) },
}));

const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'panabot-parity-bridge-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe('parityBridge', () => {
  it('collects parity state and executes permission, MCP, email, CRM, visual, and local API actions', async () => {
    const dir = makeTempDir();
    const scope = { organizationId: null, ownerKey: 'owner-1' };
    const repo = new PanabotRepository(dir, scope);
    const workspace: Workspace = {
      directory: dir,
      files: new PanabotFiles(path.join(dir, 'files')),
      repo,
      scope,
    };

    let permissionLevel: SessionPermissionLevel = 'none';
    let liveVoiceState: 'idle' | 'listening' = 'idle';
    let localApi: { running: boolean; token?: string; url?: string } = { running: false };

    const deps: ParityControllerDeps = {
      connectRemote: vi.fn(async () => true),
      diagnoseComputer: vi.fn(async () => ({
        details: 'wayland ok',
        displayServer: 'wayland-xwayland' as const,
        ok: true,
        supported: true,
      })),
      getComputerActive: () => false,
      getLiveVoiceState: () => liveVoiceState,
      getLocalApiState: () => localApi,
      getMainWindow: () => ({}) as never,
      getPermissionLevel: () => permissionLevel,
      getRemoteHost: () => null,
      getRuntime: vi.fn(async () => ({
        askSideQuestion: async () => ({ answer: 'Side answer!' }),
      })) as never,
      hostRemote: vi.fn(async () => ({ addresses: ['192.168.1.5'], code: 'ABC-123' })),
      killAll: async () => {
        permissionLevel = 'none';
      },
      setLiveVoiceState: (state) => {
        liveVoiceState = state;
      },
      setPermissionLevel: async (_scope, level) => {
        permissionLevel = level;
        return level;
      },
      startLocalApi: async () => {
        localApi = { running: true, token: 'tok-1', url: 'http://127.0.0.1:45555' };
        return localApi;
      },
      stopLocalApi: async () => {
        localApi = { running: false };
      },
      stopRemote: vi.fn(),
    };

    try {
      await runParityAction(
        workspace,
        { level: 'read_and_workspace', type: 'setPermission' },
        deps,
      );
      await runParityAction(
        workspace,
        {
          args: ['-y', 'demo-mcp'],
          command: 'npx',
          name: 'Demo MCP',
          transport: 'stdio',
          type: 'upsertMcpServer',
        },
        deps,
      );
      await runParityAction(
        workspace,
        {
          address: 'bot@example.com',
          imapHost: 'imap.example.com',
          label: 'Work',
          smtpHost: 'smtp.example.com',
          type: 'addEmailAccount',
          username: 'bot@example.com',
        },
        deps,
      );
      await runParityAction(
        workspace,
        {
          amount: 1200,
          contactId: 'c-1',
          currency: 'USD',
          kind: 'proposal',
          title: 'Q4 Retainer',
          type: 'upsertCrmRecord',
        },
        deps,
      );
      const visual = repo.richOutputs.saveVisual('run-1', 'Chart', '<h1>OK</h1>', 240);
      await runParityAction(workspace, { type: 'startLocalApi' }, deps);
      await runParityAction(workspace, { state: 'listening', type: 'setLiveVoice' }, deps);

      const state = collectParityState(workspace, deps);
      expect(state.permissionLevel).toBe('read_and_workspace');
      expect(state.mcpServers).toHaveLength(1);
      expect(state.emailAccounts).toHaveLength(1);
      expect(state.crmRecords).toHaveLength(1);
      expect(state.htmlVisuals).toHaveLength(1);
      expect(state.localApi.running).toBe(true);
      expect(state.liveVoiceState).toBe('listening');

      await runParityAction(
        workspace,
        { approved: true, id: state.crmRecords[0]!.id, type: 'decideCrmProposal' },
        deps,
      );
      await runParityAction(workspace, { id: visual.id, type: 'deleteHtmlVisual' }, deps);
      await runParityAction(
        workspace,
        { id: state.mcpServers[0]!.id, type: 'removeMcpServer' },
        deps,
      );
      await runParityAction(
        workspace,
        { id: state.emailAccounts[0]!.id, type: 'removeEmailAccount' },
        deps,
      );
      await runParityAction(workspace, { type: 'killAll' }, deps);
      await runParityAction(workspace, { type: 'stopLocalApi' }, deps);

      const after = collectParityState(workspace, deps);
      expect(after.permissionLevel).toBe('none');
      expect(after.mcpServers).toHaveLength(0);
      expect(after.emailAccounts).toHaveLength(0);
      expect(after.htmlVisuals).toHaveLength(0);
      expect(after.crmRecords[0]!.status).toBe('approved');
      expect(after.localApi.running).toBe(false);

      // Strict Zod validation rejects malformed parityAction payloads and unsafe publish URLs.
      await expect(
        runParityAction(
          workspace,
          { allowed: true, permission: 'terminal', type: 'setPermission' } as never,
          deps,
        ),
      ).rejects.toThrow('PANABOT_REQUEST');
      await expect(
        runParityAction(
          workspace,
          { publicUrl: 'javascript:alert(1)', slug: 'demo', type: 'publishSite' },
          deps,
        ),
      ).rejects.toThrow();

      // Phase 3: Vault secrets list names only (never values), and Memory Inspector deletes scoped memories
      const savedMem = repo.memory.save('agent', 'bot-1', 'Remember Persian format', ['locale']);
      repo.collaboration.postChannelMessage({
        content: 'Hello team',
        groupId: 'group-1',
        senderId: 'user',
        senderKind: 'user',
        senderName: 'User',
      });
      await runParityAction(
        workspace,
        { name: 'github-pat', type: 'saveVaultSecret', value: 'ghp_supersecret123' },
        deps,
      );
      const withVault = collectParityState(workspace, deps);
      expect(withVault.vaultAvailable).toBe(true);
      expect(withVault.vaultSecrets).toContain('github-pat');
      expect(JSON.stringify(withVault)).not.toContain('ghp_supersecret123');
      expect(withVault.memories?.some((m) => m.id === savedMem.id)).toBe(true);
      expect(withVault.channelMessages?.some((m) => m.content === 'Hello team')).toBe(true);

      await runParityAction(workspace, { id: savedMem.id, type: 'deleteMemory' }, deps);
      await runParityAction(workspace, { name: 'github-pat', type: 'deleteVaultSecret' }, deps);
      const cleaned = collectParityState(workspace, deps);
      expect(cleaned.vaultSecrets).not.toContain('github-pat');
      expect(cleaned.memories?.some((m) => m.id === savedMem.id)).toBe(false);
    } finally {
      repo.close();
    }
  });
});
