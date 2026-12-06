import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import type { BrowserWindow } from 'electron';
import { dialog } from 'electron';

import type {
  PanabotParityAction,
  PanabotParityState,
  PanabotScope,
} from '~common/panabot/contracts';

import {
  buildRedactedDiagnosticReport,
  exportAgentBundle,
  importAgentBundle,
} from './agentManagement';
import { parseNordPassCsv } from './crm/advancedCrm';
import type { DesktopControlDiagnostics } from './device/computer';
import { supportsDesktopControl } from './device/computer';
import type { SessionPermissionLevel } from './device/permissions';
import { loadSkillPackage } from './localMcp';
import { exportRoutinesToIcs } from './repositorySchedule';
import type { PanabotRuntime, Workspace } from './runtime';

export interface ParityControllerDeps {
  connectRemote: (scope: PanabotScope, botId: string, code: string) => Promise<boolean>;
  diagnoseComputer: () => Promise<DesktopControlDiagnostics>;
  getComputerActive: (scope: PanabotScope) => boolean;
  getLiveVoiceState: () => PanabotParityState['liveVoiceState'];
  getLocalApiState: () => PanabotParityState['localApi'];
  getMainWindow: () => BrowserWindow;
  getPermissionLevel: (scope: PanabotScope) => SessionPermissionLevel;
  getRemoteHost: () => { addresses: string[]; code: string } | null;
  getRuntime: () => Promise<PanabotRuntime>;
  hostRemote: (
    scope: PanabotScope,
    address?: string,
  ) => Promise<{ addresses: string[]; code: string }>;
  killAll: (scope: PanabotScope) => Promise<void>;
  setLiveVoiceState: (state: 'idle' | 'listening') => void;
  setPermissionLevel: (
    scope: PanabotScope,
    level: SessionPermissionLevel,
  ) => Promise<SessionPermissionLevel>;
  startLocalApi: (scope: PanabotScope) => Promise<PanabotParityState['localApi']>;
  stopLocalApi: () => Promise<void>;
  stopRemote: () => void;
}

export function collectParityState(
  workspace: Workspace,
  deps: ParityControllerDeps,
): PanabotParityState {
  const { repo, scope } = workspace;
  return {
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
    localApi: deps.getLocalApiState(),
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
    permissionLevel: deps.getPermissionLevel(scope),
    remoteHost: deps.getRemoteHost(),
    sites: repo.sites.listSites(),
  };
}

export async function runParityAction(
  workspace: Workspace,
  action: PanabotParityAction,
  deps: ParityControllerDeps,
): Promise<unknown> {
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
      deps.stopRemote();
      return { ok: true };
    }
    case 'connectRemote': {
      const connected = await deps.connectRemote(scope, action.botId, action.code);
      return { connected };
    }
    case 'askSideQuestion': {
      const runtime = await deps.getRuntime();
      return runtime.askSideQuestion(scope, action.botId, action.question, action.threadId);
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
      if (selection.canceled || !selection.filePaths[0]) return null;
      const loaded = await loadSkillPackage(selection.filePaths[0]);
      const botIds = action.botId ? [action.botId] : [];
      const snap = repo.execute({
        botIds,
        commandId: randomUUID(),
        content: loaded.body,
        name: loaded.name,
        type: 'saveSkill',
      });
      return { name: loaded.name, skillCount: snap.skills.length };
    }
    case 'exportAgentBundle': {
      const bytes = exportAgentBundle(repo, action.botId);
      const bot = repo.getBot(action.botId);
      const safeName = (bot?.name || 'agent').replaceAll(/[^\w-]+/g, '-').toLowerCase();
      const save = await dialog.showSaveDialog(deps.getMainWindow(), {
        defaultPath: `${safeName}-bundle.zip`,
        filters: [{ extensions: ['zip'], name: 'PanaBot Agent Bundle' }],
      });
      if (save.canceled || !save.filePath) return { saved: false };
      await writeFile(save.filePath, bytes);
      return { path: save.filePath, saved: true };
    }
    case 'importAgentBundle': {
      const open = await dialog.showOpenDialog(deps.getMainWindow(), {
        filters: [{ extensions: ['zip'], name: 'PanaBot Agent Bundle' }],
        properties: ['openFile'],
      });
      if (open.canceled || !open.filePaths[0]) return null;
      const bytes = await readFile(open.filePaths[0]);
      const firstModel = repo.snapshot().bots[0]?.model || 'openai/gpt-4o-mini';
      const bot = importAgentBundle(repo, bytes, firstModel);
      return { bot };
    }
    case 'exportDiagnostics': {
      const diag = await deps.diagnoseComputer().catch(() => null);
      const report = buildRedactedDiagnosticReport(repo, {
        computerDiagnostics: diag,
        localApiRunning: deps.getLocalApiState().running,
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
      if (save.canceled || !save.filePath) return { saved: false };
      await writeFile(save.filePath, ics, 'utf8');
      return { path: save.filePath, saved: true };
    }
    case 'addEmailAccount': {
      return repo.email.upsertAccount({
        address: action.address,
        config: {
          imapHost: action.imapHost,
          imapPort: action.imapPort ?? 993,
          smtpHost: action.smtpHost,
          smtpPort: action.smtpPort ?? 465,
          tls: true,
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
      await deps.stopLocalApi();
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
        status: action.status || 'draft',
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
      if (open.canceled || !open.filePaths[0]) return null;
      const csv = await readFile(open.filePaths[0], 'utf8');
      const entries = parseNordPassCsv(csv);
      return { count: entries.length, names: entries.slice(0, 20).map((e) => e.name) };
    }
    case 'setLiveVoice': {
      deps.setLiveVoiceState(action.state);
      return { state: deps.getLiveVoiceState() };
    }
  }
}
