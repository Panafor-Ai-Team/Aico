import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import { DEFAULT_MODEL, isCvcModelId, toLiveManagedModelId } from '@lobechat/business-const';
import type { BrowserWindow } from 'electron';
import { dialog, safeStorage, shell } from 'electron';
import { z } from 'zod';

import type {
  PanabotParityAction,
  PanabotParityState,
  PanabotScope,
} from '~common/panabot/contracts';

import type { AccountMemoryLayer, SharedAccountMemoryItem } from './accountMemory';
import {
  buildRedactedDiagnosticReport,
  exportAgentBundle,
  importAgentBundle,
} from './agentManagement';
import { parseNordPassCsv } from './crm/advancedCrm';
import type { DesktopControlDiagnostics } from './device/computer';
import { supportsDesktopControl } from './device/computer';
import type { SessionPermissionLevel } from './device/permissions';
import { IntegrationVault } from './integrations/vault';
import { loadSkillPackage } from './localMcp';
import { exportRoutinesToIcs } from './repositorySchedule';
import type { PanabotRuntime, Workspace } from './runtime';

const parityActionSchema = z.discriminatedUnion('type', [
  z
    .object({
      level: z.enum(['none', 'read_and_workspace', 'full_control']),
      type: z.literal('setPermission'),
    })
    .strict(),
  z.object({ type: z.literal('killAll') }).strict(),
  z.object({ type: z.literal('diagnoseComputer') }).strict(),
  z
    .object({
      address: z.string().trim().min(1).max(128).optional(),
      type: z.literal('hostRemote'),
    })
    .strict(),
  z.object({ type: z.literal('stopRemote') }).strict(),
  z
    .object({
      botId: z.string().uuid(),
      code: z.string().trim().min(1).max(256),
      type: z.literal('connectRemote'),
    })
    .strict(),
  z
    .object({
      botId: z.string().uuid(),
      question: z.string().trim().min(1).max(4000),
      threadId: z.string().uuid().nullable().optional(),
      type: z.literal('askSideQuestion'),
    })
    .strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('deleteDashboardCard') }).strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('deleteHtmlVisual') }).strict(),
  z
    .object({ tableName: z.string().trim().min(1).max(128), type: z.literal('queryDataTable') })
    .strict(),
  z
    .object({
      args: z.array(z.string().max(1000)).max(64).optional(),
      command: z.string().trim().min(1).max(512).optional(),
      enabled: z.boolean().optional(),
      id: z.string().min(1).max(128).optional(),
      name: z.string().trim().min(1).max(120),
      transport: z.enum(['stdio', 'http']),
      type: z.literal('upsertMcpServer'),
      url: z.string().url().max(2048).optional(),
    })
    .strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('removeMcpServer') }).strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('listMcpTools') }).strict(),
  z.object({ botId: z.string().uuid().optional(), type: z.literal('importSkillDir') }).strict(),
  z.object({ botId: z.string().uuid(), type: z.literal('exportAgentBundle') }).strict(),
  z.object({ type: z.literal('importAgentBundle') }).strict(),
  z.object({ type: z.literal('exportDiagnostics') }).strict(),
  z.object({ type: z.literal('exportScheduleIcs') }).strict(),
  z
    .object({
      address: z.string().email().max(254),
      imapHost: z.string().trim().min(1).max(255),
      imapPort: z.number().int().min(1).max(65535).optional(),
      label: z.string().trim().min(1).max(120),
      password: z.string().min(1).max(512).optional(),
      passwordRef: z.string().trim().min(1).max(120).optional(),
      smtpHost: z.string().trim().min(1).max(255),
      smtpPort: z.number().int().min(1).max(65535).optional(),
      tls: z.boolean().optional(),
      type: z.literal('addEmailAccount'),
      username: z.string().trim().min(1).max(254),
    })
    .strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('removeEmailAccount') }).strict(),
  z
    .object({
      accountId: z.string().min(1).max(128),
      actionType: z.enum(['forward_to_agent', 'auto_label', 'notify']),
      fromIncludes: z.string().max(256).optional(),
      name: z.string().trim().min(1).max(120),
      subjectIncludes: z.string().max(256).optional(),
      target: z.string().max(256).optional(),
      type: z.literal('addEmailRule'),
    })
    .strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('removeEmailRule') }).strict(),
  z.object({ slug: z.string().trim().min(1).max(64), type: z.literal('previewSite') }).strict(),
  z
    .object({
      publicUrl: z.string().url().max(2048).optional(),
      slug: z.string().trim().min(1).max(64),
      type: z.literal('publishSite'),
    })
    .strict(),
  z.object({ slug: z.string().trim().min(1).max(64), type: z.literal('deleteSite') }).strict(),
  z.object({ type: z.literal('stopSitePreviews') }).strict(),
  z.object({ type: z.literal('startLocalApi') }).strict(),
  z.object({ type: z.literal('stopLocalApi') }).strict(),
  z.object({ id: z.string().min(1).max(128), type: z.literal('closeEventWait') }).strict(),
  z
    .object({
      amount: z.number().finite().optional(),
      contactId: z.string().trim().min(1).max(128),
      currency: z.string().trim().min(1).max(16).optional(),
      kind: z.enum(['metadata', 'payment_plan', 'proposal']),
      notes: z.string().max(4000).optional(),
      status: z.string().trim().min(1).max(64).optional(),
      title: z.string().max(240).optional(),
      type: z.literal('upsertCrmRecord'),
    })
    .strict(),
  z
    .object({
      approved: z.boolean(),
      id: z.string().min(1).max(128),
      type: z.literal('decideCrmProposal'),
    })
    .strict(),
  z.object({ type: z.literal('importNordPassCsv') }).strict(),
  z
    .object({
      name: z.string().trim().min(1).max(64),
      type: z.literal('saveVaultSecret'),
      value: z.string().min(1).max(8192),
    })
    .strict(),
  z
    .object({ name: z.string().trim().min(1).max(64), type: z.literal('deleteVaultSecret') })
    .strict(),
  z
    .object({
      id: z.string().min(1).max(128),
      layer: z.enum(['activity', 'context', 'experience', 'identity', 'preference']).optional(),
      source: z.enum(['local', 'panachat']).optional(),
      type: z.literal('deleteMemory'),
    })
    .strict(),
  z
    .object({
      content: z.string().trim().min(1).max(2000),
      kind: z.enum(['context', 'preference']).optional(),
      type: z.literal('saveMemory'),
    })
    .strict(),
  z.object({ slug: z.string().trim().min(1).max(64), type: z.literal('openSitePreview') }).strict(),
  z.object({ type: z.literal('openWhatsApp') }).strict(),
  z
    .object({
      contactId: z.string().uuid().optional(),
      prompt: z.string().trim().min(1).max(32_000),
      type: z.literal('runWorkflowGraph'),
      workflowId: z.string().uuid(),
    })
    .strict(),
  z.object({ type: z.literal('pollEmailRules') }).strict(),
  z.object({ state: z.enum(['idle', 'listening']), type: z.literal('setLiveVoice') }).strict(),
]);

export interface ParityControllerDeps {
  confirmStdioMcp?: (command: string, args: string[]) => Promise<boolean>;
  connectRemote: (scope: PanabotScope, botId: string, code: string) => Promise<boolean>;
  deleteAccountMemory?: (
    scope: PanabotScope,
    id: string,
    layer: AccountMemoryLayer,
  ) => Promise<boolean>;
  diagnoseComputer: () => Promise<DesktopControlDiagnostics>;
  getComputerActive: (scope: PanabotScope) => boolean;
  getLiveVoiceState: () => PanabotParityState['liveVoiceState'];
  getLocalApiState: (scope: PanabotScope) => PanabotParityState['localApi'];
  getMainWindow: () => BrowserWindow;
  getPermissionLevel: (scope: PanabotScope) => SessionPermissionLevel;
  getRemoteHost: (scope: PanabotScope) => { addresses: string[]; code: string } | null;
  getRuntime: () => Promise<PanabotRuntime>;
  hostRemote: (
    scope: PanabotScope,
    address?: string,
  ) => Promise<{ addresses: string[]; code: string }>;
  killAll: (scope: PanabotScope) => Promise<void>;
  listAccountMemories?: (
    scope: PanabotScope,
    fresh?: boolean,
  ) => Promise<{
    enabled: boolean;
    items: SharedAccountMemoryItem[];
    synced: boolean;
  }>;
  openWhatsApp?: (scope: PanabotScope) => Promise<void>;
  saveAccountMemory?: (
    scope: PanabotScope,
    text: string,
    kind: 'context' | 'preference',
  ) => Promise<boolean>;
  setLiveVoiceState: (state: 'idle' | 'listening') => void;
  setPermissionLevel: (
    scope: PanabotScope,
    level: SessionPermissionLevel,
  ) => Promise<SessionPermissionLevel>;
  startLocalApi: (scope: PanabotScope) => Promise<PanabotParityState['localApi']>;
  stopLocalApi: (scope: PanabotScope) => Promise<void>;
  stopRemote: (scope: PanabotScope) => void;
}

function makeVaultAlias(prefix: string, raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/gu, '-')
    .replaceAll(/-+/gu, '-')
    .replaceAll(/^-|-$/gu, '')
    .slice(0, 48);
  return `${prefix}-${cleaned || randomUUID().slice(0, 8)}`.slice(0, 64);
}

export async function collectParityState(
  workspace: Workspace,
  deps: ParityControllerDeps,
  options: { freshMemories?: boolean; includeMemories?: boolean } = {},
): Promise<PanabotParityState> {
  const { repo, scope } = workspace;
  const includeMemories = options.includeMemories !== false;
  let vaultAvailable: boolean;
  let vaultSecrets: string[] = [];
  try {
    const vault = new IntegrationVault(workspace.directory, safeStorage);
    vaultAvailable = vault.available();
    if (vaultAvailable) {
      vaultSecrets = vault.list().credentials;
    }
  } catch {
    vaultAvailable = false;
    vaultSecrets = [];
  }
  const sharedMemoryResult =
    includeMemories && deps.listAccountMemories
      ? await deps
          .listAccountMemories(scope, options.freshMemories === true)
          .catch(() => ({ enabled: false, items: [] as SharedAccountMemoryItem[], synced: false }))
      : { enabled: false, items: [] as SharedAccountMemoryItem[], synced: false };
  const sharedMemories: NonNullable<PanabotParityState['memories']> = sharedMemoryResult.items.map(
    (item) => ({
      content: item.content,
      createdAt: item.createdAt,
      id: item.id,
      layer: item.layer,
      scopeId: scope.ownerKey,
      scopeKind: 'account',
      source: 'panachat',
      tags: item.tags,
      ...(item.title ? { title: item.title } : {}),
    }),
  );
  const localMemories: NonNullable<PanabotParityState['memories']> = repo.memory
    .listAll(200)
    .map((m) => ({
      content: m.content,
      createdAt: m.createdAt,
      id: m.id,
      scopeId: m.scopeId,
      scopeKind: m.scopeKind,
      source: 'local',
      tags: m.tags,
    }));
  const mergedMemories = [...sharedMemories, ...localMemories].sort(
    (a, b) => b.createdAt - a.createdAt,
  );
  return {
    channelMessages: repo.collaboration.listRecentAllGroups(120).map((m) => ({
      content: m.content,
      createdAt: m.createdAt,
      groupId: m.groupId,
      id: m.id,
      senderId: m.senderId,
      senderKind: m.senderKind,
      senderName: m.senderName,
    })),
    computerActive: deps.getComputerActive(scope),
    computerSupported: supportsDesktopControl(),
    crmRecords: repo.crm.listAllRecords().map((r) => ({
      amount: typeof r.payload.amount === 'number' ? r.payload.amount : undefined,
      contactId: r.contactId,
      currency: typeof r.payload.currency === 'string' ? r.payload.currency : undefined,
      id: r.id,
      kind: r.kind,
      payload: r.payload,
      status: r.status,
      updatedAt: r.updatedAt,
    })),
    dashboardCards: repo.richOutputs.listCards().map((c) => ({
      botId: c.botId,
      data: c.config,
      id: c.id,
      kind: c.kind,
      title: c.title,
      updatedAt: c.updatedAt,
    })),
    dataTables: repo.richOutputs.listTables(),
    emailAccounts: repo.email.listAccounts().map((a) => ({
      address: a.address,
      id: a.id,
      imapHost: a.config.imapHost,
      label: a.label,
      smtpHost: a.config.smtpHost,
      updatedAt: a.updatedAt,
    })),
    emailRules: repo.email.listAllRules().map((r) => ({
      accountId: r.accountId,
      action: r.action as unknown as Record<string, unknown>,
      condition: r.condition as unknown as Record<string, unknown>,
      enabled: r.enabled,
      id: r.id,
      name: r.name,
      updatedAt: r.updatedAt,
    })),
    eventWaits: repo.eventWaits.listWaiting().map((w) => ({
      botId: w.botId,
      createdAt: w.createdAt,
      description: Object.entries(w.eventFilter)
        .map(([k, v]) => `${k}=${v}`)
        .join(', '),
      id: w.id,
      matchPattern: JSON.stringify(w.eventFilter),
      provider: w.provider,
      runId: w.runId ?? '',
      status: w.status,
    })),
    htmlVisuals: repo.richOutputs.listVisuals(),
    liveVoiceState: deps.getLiveVoiceState(),
    localApi: deps.getLocalApiState(scope),
    mcpServers: repo.localMcp.listServers().map((s) => ({
      args: s.config.transport === 'stdio' ? s.config.args : undefined,
      command: s.config.transport === 'stdio' ? s.config.command : undefined,
      enabled: s.enabled,
      id: s.id,
      name: s.name,
      transport: s.transport,
      updatedAt: s.updatedAt,
      url: s.config.transport === 'http' ? s.config.url : undefined,
    })),
    memories: mergedMemories,
    memorySync: {
      accountEnabled: sharedMemoryResult.enabled,
      mode: 'unified_shared',
      synced: sharedMemoryResult.synced,
    },
    permissionLevel: deps.getPermissionLevel(scope),
    remoteHost: deps.getRemoteHost(scope),
    sites: repo.sites.listSites(),
    vaultAvailable,
    vaultSecrets,
  };
}

export async function runParityAction(
  workspace: Workspace,
  rawAction: PanabotParityAction,
  deps: ParityControllerDeps,
  check: () => void = () => {},
): Promise<unknown> {
  const parsed = parityActionSchema.safeParse(rawAction);
  if (!parsed.success) throw new Error('PANABOT_REQUEST');
  const action = parsed.data;
  const { repo, scope } = workspace;
  switch (action.type) {
    case 'setPermission': {
      const level = await deps.setPermissionLevel(scope, action.level);
      return { permissionLevel: level };
    }
    case 'killAll': {
      await deps.killAll(scope);
      return { ok: true };
    }
    case 'diagnoseComputer': {
      return deps.diagnoseComputer();
    }
    case 'hostRemote': {
      return deps.hostRemote(scope, action.address);
    }
    case 'stopRemote': {
      deps.stopRemote(scope);
      return { ok: true };
    }
    case 'connectRemote': {
      const connected = await deps.connectRemote(scope, action.botId, action.code);
      return { connected };
    }
    case 'askSideQuestion': {
      const runtime = await deps.getRuntime();
      return runtime.askSideQuestion(
        scope,
        action.botId,
        action.question,
        action.threadId ?? undefined,
      );
    }
    case 'deleteDashboardCard': {
      return { deleted: repo.richOutputs.deleteCard(action.id) };
    }
    case 'deleteHtmlVisual': {
      return { deleted: repo.richOutputs.deleteVisual(action.id) };
    }
    case 'queryDataTable': {
      return { rows: repo.richOutputs.queryRows(action.tableName, undefined, 200) };
    }
    case 'upsertMcpServer': {
      if (action.transport === 'stdio') {
        if (!action.command) throw new Error('PANABOT_REQUEST');
        if (deps.confirmStdioMcp) {
          const ok = await deps.confirmStdioMcp(action.command, action.args ?? []);
          check();
          if (!ok) return { declined: true };
        }
      } else if (!action.url) {
        throw new Error('PANABOT_REQUEST');
      }
      return repo.localMcp.upsertServer({
        config:
          action.transport === 'stdio'
            ? {
                args: action.args,
                command: action.command || '',
                transport: 'stdio',
              }
            : {
                transport: 'http',
                url: action.url || '',
              },
        enabled: action.enabled ?? true,
        id: action.id,
        name: action.name,
      });
    }
    case 'removeMcpServer': {
      return { deleted: repo.localMcp.removeServer(action.id) };
    }
    case 'listMcpTools': {
      return { tools: await repo.localMcp.listTools(action.id) };
    }
    case 'importSkillDir': {
      const selection = await dialog.showOpenDialog(deps.getMainWindow(), {
        properties: ['openDirectory'],
      });
      check();
      if (selection.canceled || !selection.filePaths[0]) return null;
      const loaded = await loadSkillPackage(selection.filePaths[0]);
      check();
      const parts = [loaded.body];
      if (loaded.description) parts.unshift(`> ${loaded.description}`);
      if (loaded.files.length > 0) {
        parts.push(`\n\nBundled files: ${loaded.files.slice(0, 30).join(', ')}`);
      }
      const botIds = action.botId ? [action.botId] : [];
      const snap = repo.execute({
        botIds,
        commandId: randomUUID(),
        content: parts.join('\n\n').slice(0, 32_000),
        name: loaded.name,
        type: 'saveSkill',
      });
      return { files: loaded.files.length, name: loaded.name, skillCount: snap.skills.length };
    }
    case 'exportAgentBundle': {
      const bytes = exportAgentBundle(repo, action.botId);
      const bot = repo.getBot(action.botId);
      const safeName = (bot?.name || 'agent').replaceAll(/[^\w-]+/g, '-').toLowerCase();
      const save = await dialog.showSaveDialog(deps.getMainWindow(), {
        defaultPath: `${safeName}-bundle.zip`,
        filters: [{ extensions: ['zip'], name: 'PanaBot Agent Bundle' }],
      });
      check();
      if (save.canceled || !save.filePath) return { saved: false };
      await writeFile(save.filePath, bytes);
      return { path: save.filePath, saved: true };
    }
    case 'importAgentBundle': {
      const open = await dialog.showOpenDialog(deps.getMainWindow(), {
        filters: [{ extensions: ['zip'], name: 'PanaBot Agent Bundle' }],
        properties: ['openFile'],
      });
      check();
      if (open.canceled || !open.filePaths[0]) return null;
      const bytes = await readFile(open.filePaths[0]);
      check();
      const firstModel = repo.snapshot().bots[0]?.model;
      const fallback =
        firstModel && isCvcModelId(firstModel) ? toLiveManagedModelId(firstModel) : DEFAULT_MODEL;
      const bot = importAgentBundle(repo, bytes, fallback);
      return { bot };
    }
    case 'exportDiagnostics': {
      const diag = await deps.diagnoseComputer().catch(() => null);
      const report = buildRedactedDiagnosticReport(repo, {
        computerDiagnostics: diag,
        localApiRunning: deps.getLocalApiState(scope).running,
        permissionLevel: deps.getPermissionLevel(scope),
      });
      return { report };
    }
    case 'exportScheduleIcs': {
      const ics = exportRoutinesToIcs(repo.snapshot().routines);
      const save = await dialog.showSaveDialog(deps.getMainWindow(), {
        defaultPath: 'panabot-schedule.ics',
        filters: [{ extensions: ['ics'], name: 'iCalendar' }],
      });
      check();
      if (save.canceled || !save.filePath) return { saved: false };
      await writeFile(save.filePath, ics, 'utf8');
      return { path: save.filePath, saved: true };
    }
    case 'addEmailAccount': {
      let passwordCipher = action.passwordRef;
      if (action.password) {
        const vault = new IntegrationVault(workspace.directory, safeStorage);
        if (vault.available()) {
          const alias = makeVaultAlias('email', action.address);
          vault.put(alias, action.password);
          passwordCipher = `vault:${alias}`;
        }
      }
      const smtpPort = action.smtpPort ?? 465;
      return repo.email.upsertAccount({
        address: action.address,
        config: {
          imapHost: action.imapHost,
          imapPort: action.imapPort ?? 993,
          ...(passwordCipher && { passwordCipher }),
          smtpHost: action.smtpHost,
          smtpPort,
          tls: action.tls ?? smtpPort === 465,
          username: action.username,
        },
        label: action.label,
      });
    }
    case 'removeEmailAccount': {
      return { deleted: repo.email.removeAccount(action.id) };
    }
    case 'addEmailRule': {
      return repo.email.saveRule({
        accountId: action.accountId,
        action:
          action.actionType === 'forward_to_agent'
            ? { botId: action.target, type: 'forward_to_agent' }
            : action.actionType === 'auto_label'
              ? { label: action.target, type: 'auto_label' }
              : { type: 'notify' },
        condition: {
          ...(action.fromIncludes && { fromIncludes: action.fromIncludes }),
          ...(action.subjectIncludes && { subjectIncludes: action.subjectIncludes }),
        },
        enabled: true,
        name: action.name,
      });
    }
    case 'removeEmailRule': {
      return { deleted: repo.email.removeRule(action.id) };
    }
    case 'previewSite': {
      return repo.sites.startLocalPreview(action.slug);
    }
    case 'publishSite': {
      const preview = await repo.sites.startLocalPreview(action.slug);
      return repo.sites.markPublished(action.slug, action.publicUrl || preview.url);
    }
    case 'deleteSite': {
      return { deleted: repo.sites.deleteSite(action.slug) };
    }
    case 'stopSitePreviews': {
      await repo.sites.stopPreviews();
      return { ok: true };
    }
    case 'startLocalApi': {
      return deps.startLocalApi(scope);
    }
    case 'stopLocalApi': {
      await deps.stopLocalApi(scope);
      return { running: false };
    }
    case 'closeEventWait': {
      return { closed: repo.eventWaits.closeWait(action.id) };
    }
    case 'upsertCrmRecord': {
      return repo.crm.upsertRecord({
        contactId: action.contactId,
        kind: action.kind,
        payload: {
          ...(action.amount !== undefined && { amount: action.amount }),
          ...(action.currency && { currency: action.currency }),
          ...(action.title && { title: action.title }),
          ...(action.notes && { notes: action.notes }),
        },
        status: action.status || (action.kind === 'proposal' ? 'pending_approval' : 'draft'),
      });
    }
    case 'decideCrmProposal': {
      return repo.crm.decideProposal(action.id, action.approved);
    }
    case 'importNordPassCsv': {
      const open = await dialog.showOpenDialog(deps.getMainWindow(), {
        filters: [{ extensions: ['csv'], name: 'NordPass CSV' }],
        properties: ['openFile'],
      });
      check();
      if (open.canceled || !open.filePaths[0]) return null;
      const csv = await readFile(open.filePaths[0], 'utf8');
      check();
      const entries = parseNordPassCsv(csv);
      const vault = new IntegrationVault(workspace.directory, safeStorage);
      const savedNames: string[] = [];
      let skipped = 0;
      if (!vault.available()) throw new Error('PANABOT_KEYCHAIN_UNAVAILABLE');
      for (const entry of entries.slice(0, 200)) {
        try {
          const alias = makeVaultAlias('nordpass', entry.name);
          vault.put(alias, entry.password);
          savedNames.push(alias);
        } catch {
          skipped++;
        }
      }
      return { count: savedNames.length, names: savedNames.slice(0, 20), skipped };
    }
    case 'saveVaultSecret': {
      const vault = new IntegrationVault(workspace.directory, safeStorage);
      if (!vault.available()) throw new Error('PANABOT_KEYCHAIN_UNAVAILABLE');
      vault.put(action.name, action.value);
      return { name: action.name.trim(), saved: true };
    }
    case 'deleteVaultSecret': {
      const vault = new IntegrationVault(workspace.directory, safeStorage);
      if (!vault.available()) throw new Error('PANABOT_KEYCHAIN_UNAVAILABLE');
      vault.remove(action.name);
      return { deleted: true, name: action.name.trim() };
    }
    case 'saveMemory': {
      const kind = action.kind ?? 'context';
      if (deps.saveAccountMemory) {
        const saved = await deps.saveAccountMemory(scope, action.content, kind);
        return { saved, source: 'panachat' };
      }
      const entry = repo.memory.save('agent', 'workspace', action.content, [kind]);
      return { entry, saved: true, source: 'local' };
    }
    case 'deleteMemory': {
      if (action.source === 'panachat' && action.layer && deps.deleteAccountMemory) {
        const deleted = await deps.deleteAccountMemory(scope, action.id, action.layer);
        return { deleted, source: 'panachat' };
      }
      return { deleted: repo.memory.delete(action.id), source: 'local' };
    }
    case 'openSitePreview': {
      const preview = await repo.sites.startLocalPreview(action.slug);
      check();
      const parsedUrl = new URL(preview.url);
      if (parsedUrl.protocol !== 'http:' || parsedUrl.hostname !== '127.0.0.1') {
        throw new Error('PANABOT_INVALID_INPUT');
      }
      await shell.openExternal(preview.url);
      return preview;
    }
    case 'openWhatsApp': {
      if (!deps.openWhatsApp) throw new Error('PANABOT_UNAVAILABLE');
      await deps.openWhatsApp(scope);
      return { ok: true };
    }
    case 'runWorkflowGraph': {
      const runtime = await deps.getRuntime();
      return runtime.runWorkflowGraph(scope, action.workflowId, action.prompt, action.contactId);
    }
    case 'pollEmailRules': {
      const runtime = await deps.getRuntime();
      return runtime.pollEmailRules(scope);
    }
    case 'setLiveVoice': {
      deps.setLiveVoiceState(action.state);
      return { state: deps.getLiveVoiceState() };
    }
  }
}
