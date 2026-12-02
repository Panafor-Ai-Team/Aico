import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PanabotIntegrationsCtr from '@/controllers/PanabotIntegrationsCtr';
import type { PanabotScope } from '~common/panabot/contracts';

import { IntegrationVault } from './vault';

const mocks = vi.hoisted(() => ({
  cipher: {
    decryptString: (data: Buffer) => data.toString(),
    encryptString: (text: string) => Buffer.from(text),
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => true,
  },
  dialog: vi.fn(),
}));
vi.mock('electron', async () => ({
  ...(await import('../../../__mocks__/electron')),
  dialog: { showOpenDialog: mocks.dialog },
  safeStorage: mocks.cipher,
}));
vi.mock('@/controllers/PanabotCtr', () => ({ default: class Guard {} }));

const scope: PanabotScope = { organizationId: null, ownerKey: 'fixture' };

describe('integration IPC workspace lifecycle', () => {
  let directory: string;
  let active = true;
  let api: PanabotIntegrationsCtr;
  let vault: IntegrationVault;
  const listeners = new Set<(target: PanabotScope) => void>();
  function interrupt() {
    active = false;
    for (const listener of listeners) listener(scope);
  }

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'panabot-integration-ipc-'));
    listeners.clear();
    active = true;
    mocks.dialog.mockReset();
    vault = new IntegrationVault(directory, mocks.cipher);
    const guard = {
      onWorkspaceInterrupted: (listener: (target: PanabotScope) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      withWorkspace: async <T>(
        requested: PanabotScope,
        work: (workspace: object, check: () => void) => Promise<T>,
      ) => {
        const check = () => {
          if (
            !active ||
            requested?.ownerKey !== scope.ownerKey ||
            requested.organizationId !== scope.organizationId
          )
            throw new Error('PANABOT_WORKSPACE_CLOSED');
        };
        check();
        const value = await work({ directory, scope }, check);
        check();
        return value;
      },
    };
    const app = {
      browserManager: { getMainWindow: () => ({ browserWindow: {} }) },
      getController: () => guard,
    };
    api = new PanabotIntegrationsCtr(
      app as unknown as ConstructorParameters<typeof PanabotIntegrationsCtr>[0],
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  });

  it('refuses foreign scopes before the file dialog or a provider request', async () => {
    const foreign = { ...scope, organizationId: 'other' };
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(api.state({ scope: foreign })).rejects.toThrow('PANABOT_WORKSPACE_CLOSED');
    await expect(api.importCredential({ name: 'test', scope: foreign })).rejects.toThrow(
      'PANABOT_WORKSPACE_CLOSED',
    );
    await expect(api.catalogTools({ id: 'context7', scope: foreign })).rejects.toThrow(
      'PANABOT_WORKSPACE_CLOSED',
    );
    expect(mocks.dialog).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('discards a file picker result after the initiating account or device consent changed', async () => {
    const file = path.join(directory, 'fixture.key');
    writeFileSync(file, 'fixture-token');
    const picker = Promise.withResolvers<{ canceled: boolean; filePaths: string[] }>();
    mocks.dialog.mockReturnValue(picker.promise);
    const operation = api.importCredential({ name: 'work', scope });
    await vi.waitFor(() => expect(mocks.dialog).toHaveBeenCalledOnce());
    interrupt();
    picker.resolve({ canceled: false, filePaths: [file] });
    await expect(operation).rejects.toThrow('PANABOT_WORKSPACE_CLOSED');
    expect(vault.list().credentials).toEqual([]);
  });

  it('aborts an in-flight authorization on interruption even if the remote service returns a valid account', async () => {
    vault.put('work', 'fixture-token');
    const reply = Promise.withResolvers<Response>();
    const fetcher = vi.fn<typeof fetch>().mockReturnValue(reply.promise);
    vi.stubGlobal('fetch', fetcher);
    const operation = api.connect({ credential: 'work', provider: 'github', scope });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    interrupt();
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    reply.resolve(Response.json({ login: 'fixture-account' }));
    await expect(operation).rejects.toThrow('PANABOT_WORKSPACE_CLOSED');
    expect(vault.list().connections).toEqual([]);
    expect(listeners.size).toBe(0);
  });

  it('imports a token through the native dialog and sends only names back to the renderer', async () => {
    const file = path.join(directory, 'fixture.key');
    writeFileSync(file, 'sample-private-token');
    mocks.dialog.mockResolvedValue({ canceled: false, filePaths: [file] });
    expect(await api.importCredential({ name: 'work', scope })).toBe(true);
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(Response.json({ login: 'user' })),
    );
    expect(await api.connect({ credential: 'work', provider: 'github', scope })).toMatchObject({
      account: 'user',
      credential: 'work',
      provider: 'github',
    });
    const state = await api.state({ scope });
    expect(state.credentials).toEqual(['work']);
    expect(JSON.stringify(state)).not.toContain('sample-private-token');
    await api.disconnect({ provider: 'github', scope });
    await expect(api.listItems({ provider: 'github', scope })).rejects.toThrow(
      'PANABOT_CREDENTIAL_NOT_FOUND',
    );
    await api.removeCredential({ name: 'work', scope });
    expect((await api.state({ scope })).credentials).toEqual([]);
  });
  async function githubAction() {
    vault.put('work', 'secret-fixture');
    vault.record(vault.authorization('github', 'work'), 'author');
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([
          { id: 42, full_name: 'owner/docs', has_issues: true, permissions: { push: true } },
        ]),
      );
    vi.stubGlobal('fetch', fetcher);
    const draft = {
      body: 'Please review these notes.',
      id: randomUUID(),
      provider: 'github' as const,
      scope,
      targetId: '42',
      title: 'Review',
    };
    await expect(api.sendAction(draft)).rejects.toThrow('PANABOT_TARGET_EXPIRED');
    expect(fetcher).not.toHaveBeenCalled();
    expect(await api.actionTargets({ scope, provider: 'github' })).toHaveLength(1);
    return { draft, fetcher };
  }

  it('records a verified write before dispatch and deduplicates a later retry, even after the account disconnects', async () => {
    const { draft, fetcher } = await githubAction();
    await expect(api.sendAction({ ...draft, body: 'My token is secret-fixture' })).rejects.toThrow(
      'PANABOT_ACTION_CREDENTIAL',
    );
    fetcher.mockResolvedValueOnce(Response.json({ number: 12 }));
    const receipt = await api.sendAction(draft);
    expect(receipt).toMatchObject({
      status: 'succeeded',
      provider: 'github',
      target: 'owner/docs · 42',
    });
    await api.disconnect({ provider: 'github', scope });
    expect(await api.sendAction(draft)).toEqual(receipt);
    await expect(api.sendAction({ ...draft, body: 'changed' })).rejects.toThrow(
      'PANABOT_ACTION_CONFLICT',
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect((await api.state({ scope })).receipts).toEqual([receipt]);
  });

  it('keeps the operation ambiguous after cancellation or a transport failure, and distinguishes provider refusal', async () => {
    const { draft, fetcher } = await githubAction();
    const response = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(response.promise);
    const sending = api.sendAction(draft);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await api.cancelAction({ scope, id: draft.id });
    expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);
    response.resolve(Response.json({ number: 1 }));
    expect((await sending).status).toBe('needs_review');
    expect((await api.sendAction(draft)).status).toBe('needs_review');
    fetcher.mockRejectedValueOnce(new Error('transport failed'));
    expect((await api.sendAction({ ...draft, id: randomUUID() })).status).toBe('needs_review');
    fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await api.sendAction({ ...draft, id: randomUUID() })).toMatchObject({
      reason: 'PANABOT_PROVIDER_AUTH',
      status: 'failed',
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('previews only a chosen skill, redacts known secrets and discards a delayed result on revocation', async () => {
    vault.put('service', 'redact-this-literal');
    const file = path.join(directory, 'SKILL.md');
    writeFileSync(
      file,
      '---\nname: weekly-notes\n---\nSummarize notes without redact-this-literal.',
    );
    mocks.dialog
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({ canceled: false, filePaths: [file] });
    expect(await api.importSkillMarkdown({ scope })).toBeNull();
    expect(await api.importSkillMarkdown({ scope })).toEqual({
      name: 'weekly-notes',
      content: 'Summarize notes without •••.',
    });
    const picker = Promise.withResolvers<{ canceled: boolean; filePaths: string[] }>();
    mocks.dialog.mockReturnValue(picker.promise);
    const pending = api.importSkillMarkdown({ scope });
    await vi.waitFor(() => expect(mocks.dialog).toHaveBeenCalledTimes(3));
    interrupt();
    picker.resolve({ canceled: false, filePaths: [file] });
    await expect(pending).rejects.toThrow('PANABOT_WORKSPACE_CLOSED');
  });
});
