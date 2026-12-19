import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type {
  PanabotArtifact,
  PanabotCommand,
  PanabotRun,
  PanabotScope,
  PanabotUsageRange,
} from '~common/panabot/contracts';
import { resolveInvokedSkills } from '~common/panabot/defaultSkills';

import {
  type AccountMemoryLayer,
  accountMemoryNoteSchema,
  type AccountMemoryProposal,
  canExtractFromPrompt,
  readAccountMemoryProposal,
  type RetrievedAccountMemory,
  saveAccountMemoryTool,
  type SharedAccountMemoryItem,
} from './accountMemory';
import {
  agentManagementTools,
  executeAgentManagementTool,
  isAgentManagementTool,
} from './agentManagement';
import { browserAddress } from './browser/policy';
import {
  type BrowserAutomationHandle,
  browserAutomationTools,
  executeBrowserAutomationTool,
  isBrowserAutomationTool,
} from './browser/tools';
import { collaborationTools, executeCollaborationTool, isCollaborationTool } from './collaboration';
import {
  conversationMessages,
  conversationSummaryLimit,
  prepareCompaction,
} from './conversationContext';
import { advancedCrmTools, isAdvancedCrmTool } from './crm/advancedCrm';
import type { ComputerSession } from './device/computer';
import {
  ensureBotWorkspace,
  executeFilesystemTool,
  filesystemTools,
  isFilesystemTool,
} from './device/filesystem';
import {
  type ApproveSystemAction,
  type SessionPermissionLevel,
  SystemPermissionGate,
} from './device/permissions';
import type { PanabotShellManager } from './device/shell';
import { isShellTool, shellTools } from './device/shell';
import {
  emailTools,
  fetchImapInbox,
  fetchImapMessage,
  isEmailTool,
  sendSmtpMessage,
} from './email/imapSmtp';
import { eventWaitTools, isEventWaitTool } from './events/eventBridge';
import { type AttachmentMediaPart, PanabotFiles, redactSensitiveText } from './files';
import {
  askUserTool,
  browserSelectionTool,
  createFileTool,
  executeFileTool,
  fileTools,
  requestedFile,
  userQuestion,
} from './fileTools';
import type { PanabotInstallation } from './installation';
import { isLocalMcpTool, localMcpTools } from './localMcp';
import type { ModelMessage, PanabotManagedModel } from './managedModel';
import { billingScope, PanabotRunError } from './managedModel';
import type { ApproveConnector, ConnectorApproval } from './panaChatTools';
import { executePanaChatTool, isPanaChatTool, panaChatTools } from './panaChatTools';
import { DEFAULT_FALLBACK_MODEL_ID, PanabotRepository } from './repository';
import { scopeDirectory } from './repositoryDatabase';
import { resolveAvailablePanabotModel } from './resolveAvailableModel';
import {
  executeMemoryOrHistoryTool,
  isMemoryOrHistoryTool,
  memoryAndHistoryTools,
} from './scopedMemory';
import { isSitePublishingTool, sitePublishingTools } from './sites/publisher';
import { matchUsageCosts } from './usageCosts';
import { executeRichOutputTool, isRichOutputTool, richOutputTools } from './visualsAndDashboards';
import {
  executeWorkflowGraph,
  type GraphExecutionResult,
  linearToWorkflowGraph,
} from './workflows/graphEngine';

export interface Workspace {
  directory: string;
  files: PanabotFiles;
  repo: PanabotRepository;
  scope: PanabotScope;
}
export interface BrowserReader {
  automation?: (scope: PanabotScope, botId: string) => Promise<BrowserAutomationHandle>;
  available: (scope: PanabotScope, botId: string) => boolean;
  read: (scope: PanabotScope, botId: string) => Promise<{ origin: string; text: string }>;
}
interface ActiveRun {
  abort: AbortController;
  activeTool?: string;
  botId: string;
  id: string;
  sent: boolean;
  text: string;
}
interface Worker extends Workspace {
  activeRuns: Map<string, ActiveRun>;
  busyBots: Set<string>;
  live: boolean;
  sideAborts: Set<AbortController>;
}

const maxConcurrentRunsPerWorkspace = 4;

/**
 * Approval surfaces must not silently hide the tail of a long action: a
 * price change in the last clause is exactly what a reviewer needs to see
 * before approving (QA B03). Keep head and tail, marking the omitted middle.
 */
export const approvalPreview = (text: string, max = 2000): string => {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const head = Math.floor(max / 2);
  const tail = max - head;
  return `${chars.slice(0, head).join('')}\n… [${
    chars.length - max
  } chars omitted] …\n${chars.slice(-tail).join('')}`;
};

interface ScheduledComputer {
  open: (scope: PanabotScope, run: PanabotRun, signal: AbortSignal) => Promise<ComputerSession>;
  stop: (session: ComputerSession) => void;
}

export interface SystemToolProvider {
  approveAction: ApproveSystemAction;
  getLevel: (scope: PanabotScope, run: PanabotRun) => SessionPermissionLevel;
  getShellManager?: (scope: PanabotScope) => PanabotShellManager;
  shellManager: PanabotShellManager;
}

const desktopAccessTool = {
  function: {
    description:
      'Ask the user to allow control of this local computer for this session. Call it when the user asks to connect to, look at, or control their computer and desktop tools are not available. This opens the app’s native confirmation. It does not require a service connector.',
    name: 'request_desktop_access',
    parameters: { additionalProperties: false, properties: {}, type: 'object' },
  },
  type: 'function',
};

function directUserChat(run: PanabotRun) {
  return run.origin === 'chat' && !run.parentId && !run.groupId && !run.workflow && !run.routine;
}

function interactiveUserRun(run: PanabotRun) {
  return !run.routine;
}

const summaryOutputTokens = 2_048;

export class PanabotRuntime {
  private generation = 0;
  private suspended = false;
  private closed = false;
  private ticking = false;
  private timer?: NodeJS.Timeout;
  private workspaces = new Map<string, Worker>();
  private listeners = new Set<(scope: PanabotScope) => void>();
  private memoryConfiguration = 0;
  private accountMemory?: { autoExtract: boolean; enabled: boolean; ownerKey: string };
  private readonly lastEmailPollAt = new Map<string, number>();

  constructor(
    readonly installation: PanabotInstallation,
    readonly model: PanabotManagedModel,
    private readonly storageRoot: string,
    private readonly vaultRedactor: (directory: string) => (text: string) => string = () =>
      (text) =>
        text,
    private readonly getBrowserReader: () => BrowserReader | undefined = () => undefined,
    private readonly getComputer: (
      scope: PanabotScope,
      run: PanabotRun,
    ) => ComputerSession | undefined = () => undefined,
    private readonly approveConnector: ApproveConnector = async () => false,
    private readonly scheduledComputer?: ScheduledComputer,
    private readonly requestComputer?: (
      scope: PanabotScope,
      run: PanabotRun,
      signal: AbortSignal,
    ) => Promise<ComputerSession | undefined>,
    private readonly systemTools?: SystemToolProvider,
  ) {}

  start() {
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => {});
    }, 15_000);
    this.timer.unref();
    void this.tick().catch(() => {});
  }

  onWorkspaceInterrupted(listener: (scope: PanabotScope) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setConsent(enabled: boolean) {
    try {
      this.installation.setConsent(enabled);
    } finally {
      if (!enabled) this.interrupt('PANABOT_CONSENT_REQUIRED');
    }
    if (enabled) void this.tick().catch(() => {});
    return this.installation.consent;
  }

  interrupt(reason: string) {
    this.generation++;
    this.model.invalidate();
    for (const worker of this.workspaces.values()) {
      try {
        this.release(worker, reason);
      } catch {
        /* Recover any interrupted row when the scope reopens. */
      }
    }
    this.workspaces.clear();
  }

  abortScope(scope: PanabotScope, reason: string) {
    for (const worker of this.workspaces.values()) {
      if (
        worker.scope.ownerKey === scope.ownerKey &&
        worker.scope.organizationId === scope.organizationId
      ) {
        this.release(worker, reason);
      }
    }
  }

  private release(worker: Worker, reason: string) {
    if (!worker.live) return;
    worker.live = false;
    const runs = [...worker.activeRuns.values()];
    worker.activeRuns.clear();
    worker.busyBots.clear();
    for (const active of runs) active.abort.abort();
    for (const side of worker.sideAborts) side.abort();
    worker.sideAborts.clear();
    try {
      for (const active of runs) {
        worker.repo.transitionRun(active.id, active.sent ? 'needs_review' : 'paused', { reason });
      }
    } finally {
      for (const listener of this.listeners) {
        try {
          listener(worker.scope);
        } catch {
          /* Continue closing all resources for this account. */
        }
      }
      this.workspaces.delete(worker.directory);
      worker.repo.close();
    }
  }

  suspend() {
    this.suspended = true;
    this.interrupt('PANABOT_DEVICE_LOCKED');
  }
  resume() {
    this.suspended = false;
    void this.tick().catch(() => {});
  }

  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.interrupt('PANABOT_QUIT');
    this.listeners.clear();
  }

  private ensureAvailable(generation: number) {
    if (
      !this.installation.consent ||
      this.generation !== generation ||
      this.closed ||
      this.suspended
    )
      throw new Error('PANABOT_WORKSPACE_CLOSED');
  }

  private async workspace(scope: PanabotScope, generation: number) {
    this.ensureAvailable(generation);
    const directory = scopeDirectory(this.storageRoot, scope);
    try {
      await this.model.authorize(scope);
    } catch (error) {
      const existing = this.workspaces.get(directory);
      const revoked =
        error instanceof PanabotRunError &&
        (error.message === 'PANABOT_SCOPE_DENIED' || error.message === 'PANABOT_SIGN_IN');
      if (existing && revoked && this.generation === generation)
        this.release(existing, error.message);
      throw error;
    }
    this.ensureAvailable(generation);
    const current = this.workspaces.get(directory);
    if (current) return current;
    const repo = new PanabotRepository(this.storageRoot, scope);
    try {
      repo.recoverInterrupted();
      this.installation.applyPendingReset(scope, (grantTime) => repo.pauseRevokedWork(grantTime));
      const worker: Worker = {
        activeRuns: new Map(),
        busyBots: new Set(),
        directory,
        files: new PanabotFiles(directory),
        live: true,
        repo,
        scope,
        sideAborts: new Set(),
      };
      this.installation.remember(scope);
      this.workspaces.set(directory, worker);
      return worker;
    } catch (error) {
      repo.close();
      throw error;
    }
  }

  async withWorkspace<T>(
    scope: PanabotScope,
    operation: (worker: Workspace, check: () => void) => Promise<T> | T,
  ) {
    const generation = this.generation;
    const worker = await this.workspace(scope, generation);
    const check = () => {
      this.ensureAvailable(generation);
      if (!worker.live) throw new Error('PANABOT_WORKSPACE_CLOSED');
    };
    check();
    const result = await operation(worker, check);
    await this.model.authorize(scope);
    check();
    return result;
  }

  async send(scope: PanabotScope, command: PanabotCommand) {
    return this.withWorkspace(scope, () => {
      if (command.type === 'startRun') billingScope(scope, command.walletOrganizationId);
      const worker = this.workspaces.get(scopeDirectory(this.storageRoot, scope))!;
      const snapshot = worker.repo.execute(command);
      for (const active of worker.activeRuns.values()) {
        if (worker.repo.getRun(active.id)?.status === 'cancelled') active.abort.abort();
      }
      this.pump(worker);
      return snapshot;
    });
  }

  async configureAccountMemory(ownerKey: string, enabled: boolean, autoExtract = false) {
    const generation = this.generation;
    const revision = ++this.memoryConfiguration;
    if ((await this.model.identity())?.ownerKey !== ownerKey) throw new Error('PANABOT_SIGN_IN');
    this.ensureAvailable(generation);
    if (revision === this.memoryConfiguration)
      this.accountMemory = { autoExtract, enabled, ownerKey };
  }

  private canUseAccountMemory(scope: PanabotScope) {
    return this.accountMemory?.ownerKey === scope.ownerKey && this.accountMemory.enabled;
  }

  isAccountMemoryEnabled(scope: PanabotScope) {
    return this.canUseAccountMemory(scope);
  }

  async remember(
    scope: PanabotScope,
    input: unknown,
    kind: AccountMemoryProposal['kind'] = 'context',
  ) {
    const note = accountMemoryNoteSchema.safeParse(input);
    if (!note.success) throw new Error('PANABOT_INVALID_INPUT');
    return this.withWorkspace(scope, ({ directory }, check) => {
      if (!this.canUseAccountMemory(scope)) throw new Error('PANABOT_MEMORY_DISABLED');
      if (this.vaultRedactor(directory)(redactSensitiveText(note.data)) !== note.data)
        throw new Error('PANABOT_MEMORY_SENSITIVE');
      check();
      return this.model.saveAccountMemory(scope, note.data, kind);
    });
  }

  async listAccountMemories(
    scope: PanabotScope,
    query?: string,
    fresh = false,
  ): Promise<{ enabled: boolean; items: SharedAccountMemoryItem[]; synced: boolean }> {
    try {
      const items = await this.model.listAccountMemories(scope, query, undefined, fresh);
      return {
        enabled: this.canUseAccountMemory(scope),
        items,
        synced: true,
      };
    } catch {
      return {
        enabled: this.canUseAccountMemory(scope),
        items: [],
        synced: false,
      };
    }
  }

  async deleteAccountMemory(scope: PanabotScope, id: string, layer: AccountMemoryLayer) {
    return this.model.deleteAccountMemory(scope, id, layer);
  }

  async usage(scope: PanabotScope, range: PanabotUsageRange) {
    return this.withWorkspace(scope, async ({ repo }, check) => {
      const report = repo.usage(range);
      if (!report.totals.unpricedRecords || !report.totals.processedTokens) return report;
      const history = await this.model.billingUsage(scope.ownerKey).catch(() => []);
      check();
      if (!history.length) return report;

      const localReceipts = repo.usageReceipts(history);
      const otherReceipts = [...this.workspaces.values()].flatMap((workspace) =>
        workspace.live && workspace.scope.ownerKey === scope.ownerKey && workspace.repo !== repo
          ? workspace.repo.usageReceipts(history)
          : [],
      );
      const inWorkspace = new Set(localReceipts.map(({ receiptId }) => receiptId));
      const matches = matchUsageCosts([...localReceipts, ...otherReceipts], history).filter(
        ({ receiptId }) => inWorkspace.has(receiptId),
      );
      if (!matches.length) return repo.usage(range);
      repo.saveMatchedUsageCosts(matches);
      return repo.usage(range);
    });
  }

  liveProgress(scope: PanabotScope, botId?: string) {
    const directory = scopeDirectory(this.storageRoot, scope);
    const worker = this.workspaces.get(directory);
    if (!worker) return null;
    const candidates = [...worker.activeRuns.values()].reverse();
    const active = botId
      ? candidates.find(
          (item) =>
            item.botId === botId && !item.abort.signal.aborted && (item.text || item.activeTool),
        )
      : candidates.find((item) => !item.abort.signal.aborted && (item.text || item.activeTool));
    if (!active) return null;
    return {
      ...(active.activeTool && { activeTool: active.activeTool }),
      id: active.id,
      text: active.text ? this.vaultRedactor(directory)(redactSensitiveText(active.text)) : '',
    };
  }

  async tick() {
    if (!this.installation.consent || this.closed || this.suspended || this.ticking) return;
    const generation = this.generation;
    this.ticking = true;
    try {
      const session = await this.model.identity();
      this.ensureAvailable(generation);
      for (const worker of this.workspaces.values())
        if (worker.scope.ownerKey !== session?.ownerKey) this.release(worker, 'PANABOT_SIGN_IN');
      if (!session) return;
      for (const scope of this.installation.knownScopes(session.ownerKey)) {
        try {
          const worker = await this.workspace(scope, generation);
          worker.repo.claimDueRoutines();
          this.pump(worker);
          const lastPoll = this.lastEmailPollAt.get(worker.directory) ?? 0;
          if (
            Date.now() - lastPoll >= 5 * 60_000 &&
            worker.repo.email.listAllRules().some((r) => r.enabled)
          ) {
            this.lastEmailPollAt.set(worker.directory, Date.now());
            void this.pollEmailRules(scope).catch(() => {});
          }
        } catch (error) {
          // Only tear down an open workspace on confirmed identity/membership revocation;
          // transient network blips (PANABOT_UNAVAILABLE) must not kill running tasks.
          const worker = this.workspaces.get(scopeDirectory(this.storageRoot, scope));
          const revoked =
            error instanceof PanabotRunError &&
            (error.message === 'PANABOT_SCOPE_DENIED' || error.message === 'PANABOT_SIGN_IN');
          if (worker && revoked) this.release(worker, error.message);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private pump(worker: Worker) {
    if (!worker.live) return;
    while (worker.live && worker.busyBots.size < maxConcurrentRunsPerWorkspace) {
      const run = worker.repo.nextQueuedRun(worker.busyBots);
      if (!run) return;
      const active: ActiveRun = {
        abort: new AbortController(),
        botId: run.botId,
        id: run.id,
        sent: false,
        text: '',
      };
      worker.busyBots.add(run.botId);
      worker.activeRuns.set(run.id, active);
      void this.executeRun(worker, run, active)
        .catch(() => {})
        .finally(() => {
          worker.activeRuns.delete(run.id);
          worker.busyBots.delete(run.botId);
          if (worker.live) this.pump(worker);
        });
    }
  }

  private async executeRun(worker: Worker, run: PanabotRun, active: ActiveRun) {
    {
      const timeLimit = AbortSignal.timeout(15 * 60_000);
      const deadline = AbortSignal.any([active.abort.signal, timeLimit]);
      let computer: ComputerSession | undefined;
      let received = false;
      let dispatched: string | undefined;
      try {
        const directChat = directUserChat(run);
        const interactive = interactiveUserRun(run);
        const direct =
          directChat &&
          (run.walletOrganizationId ?? worker.scope.organizationId) === worker.scope.organizationId;
        if (run.routine && worker.repo.routineAllowsComputer(run)) {
          computer = await this.scheduledComputer?.open(worker.scope, run, deadline);
        } else if (interactive) {
          computer = this.getComputer(worker.scope, run);
        }
        let signal = computer ? AbortSignal.any([deadline, computer.signal]) : deadline;
        let lastTurn = computer ? 32 : 16;
        let desktopAccessRequested = false;
        const payer = billingScope(worker.scope, run.walletOrganizationId);
        signal.throwIfAborted();
        const check = () => {
          if (!worker.live || worker.repo.getRun(run.id)?.status !== 'running')
            throw new Error('PANABOT_WORKSPACE_CLOSED');
          signal.throwIfAborted();
        };
        const redact = this.vaultRedactor(worker.directory);
        const sanitize = (text: string) => redact(redactSensitiveText(text));
        const approve = (request: Omit<ConnectorApproval, 'botName'>) =>
          interactive
            ? this.approveConnector(
                {
                  args: approvalPreview(sanitize(request.args)),
                  botName: worker.repo.getBot(run.botId)?.name ?? '',
                  connector: sanitize(request.connector),
                  tool: sanitize(request.tool),
                },
                signal,
              )
            : Promise.resolve(false);
        let text: string | undefined;
        // QA B01: set when a turn fails over to the fallback model so the
        // final answer can say so instead of looking like one execution.
        let failoverModelUsed: string | undefined;
        const connectedSummary = await this.describeConnectedConnectors(
          worker.scope,
          direct,
          signal,
        );
        const botWorkspaceDir = await ensureBotWorkspace(worker.directory, run.botId);
        const permissionGate = this.systemTools
          ? new SystemPermissionGate(() => {
              if (run.routine && worker.repo.routineAllowsComputer(run)) return 'full_control';
              const configured = this.systemTools!.getLevel(worker.scope, run);
              if (configured !== 'none') return configured;
              return computer ? 'read_and_workspace' : 'none';
            }, this.systemTools.approveAction)
          : undefined;
        if (permissionGate && permissionGate.level !== 'none') lastTurn = Math.max(lastTurn, 32);
        const messages = await this.messages(
          worker,
          run,
          connectedSummary,
          permissionGate && permissionGate.level !== 'none' ? botWorkspaceDir : undefined,
        );
        let activeModelId = run.model;
        const beforeSend = () => {
          check();
          dispatched = worker.repo.recordDispatch(run.id, payer.organizationId, activeModelId);
          active.sent = true;
        };
        const settle = ({
          resolvedModelId,
          totalTokens,
          usage,
          walletCharge,
        }: Awaited<ReturnType<PanabotManagedModel['complete']>>) => {
          check();
          if (dispatched)
            worker.repo.settleRequest(run.id, dispatched, 'completed', {
              resolvedModelId,
              totalTokens,
              usage,
              walletCharge,
            });
          dispatched = undefined;
        };
        const checkpoint = worker.repo.loadRunCheckpoint(run.id);
        const latestAnswer = run.questions?.at(-1)?.answer;
        const hasCheckpoint = Boolean(checkpoint && latestAnswer != null);
        const context =
          !hasCheckpoint && text === undefined ? worker.repo.conversationContext(run) : undefined;
        if (context) {
          let { summary } = context;
          if (context.candidates.length) {
            const compaction = prepareCompaction(context.candidates, summary, sanitize);
            // QA B10: compact with a currently available model, not the run's
            // original model — it may have been removed since the chat began,
            // which used to fail summarization silently.
            const compactionModelId = await resolveAvailablePanabotModel({
              bot: worker.repo.getBot(run.botId),
              listModels: (s, sig) => this.model.models(s, sig),
              repo: worker.repo,
              requestedModelId: run.model,
              scope: payer,
              signal,
            });
            const response = await this.model.complete(
              payer,
              compactionModelId,
              compaction.messages,
              signal,
              {
                beforeSend,
                maxOutputTokens: summaryOutputTokens,
                reasoningEffort: 'low',
              },
            );
            settle(response);
            const text = sanitize(response.text).trim();
            if (
              !response.calls.length &&
              !response.hasRawToolCall &&
              response.finishReason !== 'length' &&
              response.finishReason !== 'max_tokens' &&
              text.length &&
              text.length <= conversationSummaryLimit
            ) {
              summary = { text, throughSequence: compaction.throughSequence };
              worker.repo.saveConversationSummary(run, summary);
            }
          }
          const historyMessages = conversationMessages(context.recent, summary, sanitize);
          // QA B09: history was rebuilt as text-only, so a follow-up about
          // last turn's chart reached the model imageless. Re-attach recent
          // turns' media (newest first, capped) to their user messages.
          const visibleTurns = context.recent.filter(
            (turn) => !summary || turn.sequence > summary.throughSequence,
          );
          const mediaBySequence = new Map<number, AttachmentMediaPart[]>();
          let mediaBudget = 4;
          for (const turn of [...visibleTurns].reverse()) {
            if (mediaBudget <= 0) break;
            const parts: AttachmentMediaPart[] = [];
            for (const id of turn.attachmentIds ?? []) {
              if (mediaBudget <= 0) break;
              const file = worker.repo.getAttachment(id);
              if (!file) continue;
              const media = await worker.files.mediaPart(file);
              if (media) {
                parts.push(media);
                mediaBudget -= 1;
              }
            }
            if (parts.length > 0) mediaBySequence.set(turn.sequence, parts);
          }
          // conversationMessages order: [summary?, (user, assistant) per turn]
          let historyCursor = summary ? 1 : 0;
          for (const turn of visibleTurns) {
            const parts = mediaBySequence.get(turn.sequence);
            if (parts) historyMessages[historyCursor].mediaParts = parts;
            historyCursor += 2;
          }
          messages.splice(1, 0, ...historyMessages);
        }
        const mayExtract = () =>
          this.canUseAccountMemory(worker.scope) && this.accountMemory?.autoExtract === true;
        const extractionCandidate =
          run.origin === 'chat' &&
          !run.questions?.length &&
          canExtractFromPrompt(run.prompt, sanitize);
        let proposed: AccountMemoryProposal | undefined;
        let sharedMemoryMutated = false;
        let sharedMemory: RetrievedAccountMemory | null | undefined;
        const accountMemory = async (firstTurn: boolean) => {
          if (!this.canUseAccountMemory(worker.scope)) return;
          if (sharedMemory === undefined) {
            // Workflow prompts append contact data and predecessor output. Use
            // the starting request as the search query.
            const query = run.workflow
              ? run.prompt.split(/\n(?:Selected contact:|\n)/u, 1)[0]!
              : run.prompt;
            sharedMemory =
              (await this.model.readAccountMemory(
                payer,
                sanitize(query).trim().slice(0, 700),
                signal,
                sanitize,
              )) ?? null;
          }
          if (!sharedMemory || !this.canUseAccountMemory(worker.scope)) return;
          return {
            extract: firstTurn && extractionCandidate && mayExtract(),
            prompt: sharedMemory.prompt,
          };
        };
        const requestedFiles = new Map<string, ReturnType<typeof requestedFile>>();
        const generatedBinaries: Array<{ bytes: Buffer; name: string }> = [];
        const callSignatureCounts = new Map<string, number>();
        let delegationCount = 0;
        let sawToolTurn = false;
        let frozenPreview = false;
        let waiting = false;
        const questionsAvailable = (run.questions?.length ?? 0) < 6;
        const runBot = worker.repo.getBot(run.botId);
        let startTurn = 0;
        if (checkpoint && latestAnswer != null) {
          try {
            const restoredMessages = JSON.parse(checkpoint.messagesJson) as ModelMessage[];
            const restoredFiles = JSON.parse(checkpoint.requestedFilesJson) as Array<
              [string, ReturnType<typeof requestedFile>]
            >;
            if (Array.isArray(restoredMessages) && restoredMessages.length > 0) {
              messages.length = 0;
              messages.push(...restoredMessages, {
                content: sanitize(latestAnswer),
                role: 'user',
              });
              for (const [k, v] of restoredFiles) requestedFiles.set(k, v);
              if (checkpoint.activeModelId) activeModelId = checkpoint.activeModelId;
              startTurn = Math.min(Math.max(0, checkpoint.turn), Math.max(0, lastTurn - 1));
            }
          } catch {
            /* Fall back to fresh prompt replay if checkpoint JSON is unreadable. */
          }
          worker.repo.clearRunCheckpoint(run.id);
        }
        activeModelId = await resolveAvailablePanabotModel({
          bot: runBot,
          listModels: (s, sig) => this.model.models(s, sig),
          repo: worker.repo,
          requestedModelId: activeModelId,
          scope: payer,
          signal,
        });
        const persistCheckpoint = (nextTurn: number) => {
          const safeMessages = messages.map(({ desktopImage: _d, mediaParts: _m, ...msg }) => ({
            ...msg,
            content: sanitize(msg.content),
            ...(msg.tool_calls && {
              tool_calls: msg.tool_calls.map((c) => ({
                ...c,
                function: { ...c.function, arguments: redact(c.function.arguments) },
              })),
            }),
          }));
          worker.repo.saveRunCheckpoint(run.id, {
            activeModelId,
            messagesJson: JSON.stringify(safeMessages),
            requestedFilesJson: JSON.stringify([...requestedFiles.entries()]),
            turn: nextTurn,
          });
        };
        for (let turn = startTurn; text === undefined && turn <= lastTurn; turn++) {
          check();
          const desktopAtDispatch = computer;
          const mayRequestDesktop = !!(
            interactive &&
            !computer &&
            !desktopAccessRequested &&
            this.requestComputer
          );
          const reader = this.getBrowserReader();
          const browserAvailable = reader?.available(worker.scope, run.botId);
          const browserAutomationAvailable = Boolean(
            reader?.automation &&
            (interactive || (run.routine && worker.repo.routineAllowsComputer(run))),
          );
          if (browserAutomationAvailable) lastTurn = Math.max(lastTurn, 32);
          const outbound: ModelMessage[] = messages.map((message) => ({
            ...message,
            content: redact(redactSensitiveText(message.content)),
            ...(message.tool_calls && {
              tool_calls: message.tool_calls.map((call) => ({
                ...call,
                function: { ...call.function, arguments: redact(call.function.arguments) },
              })),
            }),
          }));
          if (turn === lastTurn) {
            outbound[0]!.content +=
              '\n\nTool execution has ended for this request. Give the final answer using the completed tool results. Explain anything you could not verify.';
            outbound.push({
              content:
                'Tool execution has ended for this request and no tools are available. Do NOT call any tools or output tool tags. Write your complete final answer for the user now based on the results gathered so far, and clearly note anything you could not verify.',
              role: 'user',
            });
          }
          const activeRichOutputTools = richOutputTools.filter((t) => {
            if (t.function.name === 'ask_user_form' && !questionsAvailable) return false;
            // QA B13: don't offer generation tools in a session that has no
            // permission to act — the call could only fail downstream.
            if (
              permissionGate?.level === 'none' &&
              (t.function.name === 'generate_image' || t.function.name === 'generate_video')
            )
              return false;
            return true;
          });
          const activeBrowserAutomationTools = questionsAvailable
            ? browserAutomationTools
            : browserAutomationTools.filter(
                (t) => t.function.name !== 'browser_request_human_handoff',
              );
          const offeredTools =
            turn < lastTurn
              ? [
                  ...(computer?.tools ?? []),
                  ...(permissionGate && permissionGate.level !== 'none'
                    ? [...filesystemTools, ...shellTools]
                    : []),
                  ...(browserAutomationAvailable ? activeBrowserAutomationTools : []),
                  ...(mayRequestDesktop ? [desktopAccessTool] : []),
                  createFileTool,
                  ...panaChatTools,
                  ...memoryAndHistoryTools,
                  ...activeRichOutputTools,
                  ...collaborationTools,
                  ...agentManagementTools,
                  ...eventWaitTools,
                  ...advancedCrmTools,
                  ...(permissionGate && permissionGate.level !== 'none' ? sitePublishingTools : []),
                  ...(worker.repo.email.listAccounts().length ? emailTools : []),
                  ...(permissionGate &&
                  permissionGate.level !== 'none' &&
                  worker.repo.localMcp.listServers().some((s) => s.enabled)
                    ? localMcpTools
                    : []),
                  ...fileTools(run.attachmentIds),
                  ...(questionsAvailable ? [askUserTool] : []),
                  ...(browserAvailable ? [browserSelectionTool] : []),
                ]
              : [];
          const requestOpts = {
            accountMemory: () => accountMemory(turn === 0),
            beforeSend,
            onText: (chunk: string) => {
              if ((!sawToolTurn || !frozenPreview) && worker.live && !signal.aborted)
                active.text = chunk;
            },
            reasoningEffort: run.reasoningEffort,
            tools: offeredTools,
          };
          let response: Awaited<ReturnType<PanabotManagedModel['complete']>>;
          try {
            response = await this.model.complete(
              payer,
              activeModelId,
              outbound,
              signal,
              requestOpts,
            );
          } catch (error) {
            const failoverModel =
              runBot?.fallbackModel === null
                ? null
                : (runBot?.fallbackModel ?? DEFAULT_FALLBACK_MODEL_ID);
            if (
              error instanceof PanabotRunError &&
              (['PANABOT_RATE_LIMIT', 'PANABOT_UNAVAILABLE'].includes(error.message) ||
                (error.message === 'PANABOT_STREAM_TIMEOUT' && !active.text.trim())) &&
              failoverModel &&
              failoverModel !== activeModelId
            ) {
              if (dispatched) {
                worker.repo.settleRequest(run.id, dispatched, 'declined');
                dispatched = undefined;
              }
              const previousModelId = activeModelId;
              activeModelId = failoverModel;
              failoverModelUsed = failoverModel;
              worker.repo.appendRunEvent(run.id, 'model.fallback');
              try {
                response = await this.model.complete(
                  payer,
                  activeModelId,
                  outbound,
                  signal,
                  requestOpts,
                );
              } catch (fallbackError) {
                if (
                  fallbackError instanceof PanabotRunError &&
                  fallbackError.message === 'PANABOT_MODEL_DENIED' &&
                  failoverModel === DEFAULT_FALLBACK_MODEL_ID
                ) {
                  activeModelId = previousModelId;
                  throw error;
                }
                throw fallbackError;
              }
            } else {
              throw error;
            }
          }
          received = true;
          settle(response);
          if (turn === lastTurn && (response.hasRawToolCall || response.calls.length > 0)) {
            const recoveryOutbound = [
              ...outbound,
              {
                content:
                  'Your previous output attempted a tool call, but tool execution is finished and no tools exist. Reply directly to the user in plain text or markdown with your complete final answer now. Do not output <tool_call> or JSON tool syntax.',
                role: 'user' as const,
              },
            ];
            active.text = '';
            const recovery = await this.model.complete(
              payer,
              activeModelId,
              recoveryOutbound,
              signal,
              { ...requestOpts, tools: [] },
            );
            settle(recovery);
            response = recovery;
          }
          if (response.hasRawToolCall && !response.calls.length)
            throw new Error(turn === lastTurn ? 'PANABOT_TOOL_LIMIT' : 'PANABOT_TOOL_INPUT');
          if (!response.calls.length) {
            text = response.text;
            if (failoverModelUsed) {
              text += `\n\n[continued with fallback model: ${failoverModelUsed}]`;
            }
            // QA B11/B12: output-cap stops are accepted as complete by the
            // stream layer; mark them so a clipped answer is never shown
            // as a whole response.
            if (
              response.finishReason === 'length' ||
              response.finishReason === 'max_tokens' ||
              response.finishReason === 'max_output_tokens' ||
              response.finishReason === 'model_length'
            ) {
              text += '\n\n… [response truncated — output limit reached; ask to continue]';
              worker.repo.appendRunEvent(run.id, 'response.truncated');
            }
            break;
          }
          // Preserve an initial user-facing preamble across intermediate tool turns;
          // if the model went straight to tools without a preamble, allow the final answer
          // turn to stream live instead of staying silent.
          if (!sawToolTurn && active.text.trim().length > 0) frozenPreview = true;
          else if (!frozenPreview) active.text = '';
          sawToolTurn = true;
          const actions = response.calls.filter(
            ({ function: tool }) => tool.name !== saveAccountMemoryTool.function.name,
          );
          if (
            turn < lastTurn &&
            actions.some(
              ({ function: tool }) =>
                isPanaChatTool(tool.name) ||
                isBrowserAutomationTool(tool.name) ||
                isFilesystemTool(tool.name) ||
                isShellTool(tool.name),
            )
          )
            lastTurn = Math.max(lastTurn, 32);
          if (
            questionsAvailable &&
            turn < lastTurn &&
            actions.length === 1 &&
            actions[0].function.name === 'ask_user'
          ) {
            const question = userQuestion(actions[0].function.arguments);
            waiting = worker.repo.askUser(run.id, redact(redactSensitiveText(question)));
            if (waiting) {
              messages.push({
                content: response.text,
                role: 'assistant',
                tool_calls: response.calls,
              });
              for (const call of response.calls) {
                messages.push({
                  content: JSON.stringify({ status: 'awaiting_user_answer' }),
                  role: 'tool',
                  tool_call_id: call.id,
                });
              }
              persistCheckpoint(turn + 1);
            }
            break;
          }
          if (turn === lastTurn) throw new Error('PANABOT_TOOL_LIMIT');
          messages.push({ content: response.text, role: 'assistant', tool_calls: response.calls });
          let desktopImage: string | undefined;
          for (let callIndex = 0; callIndex < response.calls.length; callIndex++) {
            const call = response.calls[callIndex]!;
            check();
            active.activeTool = call.function.name;
            const callSig = `${call.function.name}:${call.function.arguments}`;
            const repeatCount = (callSignatureCounts.get(callSig) ?? 0) + 1;
            callSignatureCounts.set(callSig, repeatCount);
            let output: string;
            try {
              if (repeatCount >= 3) {
                output = JSON.stringify({
                  status: 'loop_detected',
                  message:
                    'This exact tool call with identical arguments was already executed twice. Use the previous result or choose a different approach.',
                });
              } else if (call.function.name === saveAccountMemoryTool.function.name) {
                const next =
                  sharedMemory &&
                  !proposed &&
                  mayExtract() &&
                  readAccountMemoryProposal(
                    call.function.arguments,
                    run.prompt,
                    sharedMemory.known,
                    sanitize,
                  );
                if (next) proposed = next;
                output = JSON.stringify({
                  status: next ? 'pending_successful_reply' : 'skipped',
                  message: 'Reply to the user normally. The app handles memory after the reply.',
                });
              } else if (isPanaChatTool(call.function.name)) {
                output = sanitize(
                  await executePanaChatTool(
                    this.model,
                    worker.scope,
                    call.function.name,
                    call.function.arguments,
                    signal,
                    {
                      allowPersonal: direct,
                      approve,
                    },
                  ),
                );
              } else if (call.function.name === desktopAccessTool.function.name) {
                output = JSON.stringify({ status: 'unavailable' });
                if (
                  mayRequestDesktop &&
                  !desktopAccessRequested &&
                  /^\{\s*\}$/u.test(call.function.arguments.trim())
                ) {
                  desktopAccessRequested = true;
                  try {
                    const granted = await this.requestComputer?.(worker.scope, run, signal);
                    check();
                    if (granted) {
                      computer = granted;
                      signal = AbortSignal.any([deadline, granted.signal]);
                      lastTurn = Math.max(lastTurn, 32);
                      output = JSON.stringify({
                        message:
                          'The user allowed desktop control for this session. The desktop, filesystem, and shell tools are now available.',
                        status: 'granted',
                        workspaceDir: botWorkspaceDir,
                      });
                    } else {
                      output = JSON.stringify({
                        status: 'declined',
                        message: 'The desktop permission request was not approved.',
                      });
                    }
                  } catch (error) {
                    check();
                    const reason =
                      error instanceof Error && /^PANABOT_COMPUTER_[A-Z_]+$/u.test(error.message)
                        ? error.message
                        : 'PANABOT_COMPUTER_UNAVAILABLE';
                    output = JSON.stringify({
                      reason,
                      status: 'unavailable',
                      message:
                        'Desktop control could not start on this computer. Service connectors do not grant desktop permission.',
                    });
                  }
                }
              } else if (isFilesystemTool(call.function.name)) {
                if (!permissionGate || permissionGate.level === 'none') {
                  output = JSON.stringify({
                    message: 'Request desktop/system access first with request_desktop_access.',
                    status: 'unavailable',
                  });
                } else {
                  output = sanitize(
                    await executeFilesystemTool(
                      call.function.name,
                      call.function.arguments,
                      botWorkspaceDir,
                      permissionGate,
                      signal,
                    ),
                  );
                }
              } else if (isShellTool(call.function.name)) {
                if (!permissionGate || !this.systemTools || permissionGate.level === 'none') {
                  output = JSON.stringify({
                    message: 'Request desktop/system access first with request_desktop_access.',
                    status: 'unavailable',
                  });
                } else {
                  const shellMgr =
                    this.systemTools.getShellManager?.(worker.scope) ??
                    this.systemTools.shellManager;
                  output = sanitize(
                    await shellMgr.execute(
                      call.function.name,
                      call.function.arguments,
                      botWorkspaceDir,
                      permissionGate,
                      signal,
                    ),
                  );
                }
              } else if (call.function.name.startsWith('desktop_')) {
                if (
                  !computer ||
                  computer !== desktopAtDispatch ||
                  this.getComputer(worker.scope, run) !== computer ||
                  (run.routine && !worker.repo.routineAllowsComputer(run))
                )
                  throw new Error('PANABOT_COMPUTER_STOPPED');
                const isGuiMutation =
                  call.function.name === 'desktop_click' ||
                  call.function.name === 'desktop_double_click' ||
                  call.function.name === 'desktop_drag' ||
                  call.function.name === 'desktop_type_text' ||
                  call.function.name === 'desktop_press_key' ||
                  call.function.name === 'desktop_scroll' ||
                  call.function.name === 'desktop_set_value';
                if (isGuiMutation && permissionGate) {
                  const allowed = await permissionGate.authorize(
                    {
                      detail: approvalPreview(call.function.arguments),
                      summary: `Desktop action: ${call.function.name}`,
                      tier: 'gui_control',
                      tool: call.function.name,
                    },
                    signal,
                  );
                  if (!allowed) {
                    output = JSON.stringify({ status: 'declined' });
                    check();
                    worker.repo.appendRunEvent(run.id, 'tool.' + call.function.name);
                    messages.push({ content: output, role: 'tool', tool_call_id: call.id });
                    continue;
                  }
                }
                const action = await computer.call(
                  call.function.name,
                  call.function.arguments,
                  signal,
                );
                check();
                output = sanitize(action.text);
                desktopImage = action.image ?? desktopImage;
              } else if (isCollaborationTool(call.function.name)) {
                output = sanitize(
                  executeCollaborationTool(
                    worker.repo.collaboration,
                    {
                      enqueueAgentWork: ({ attachmentIds, botId: targetBot, prompt }) => {
                        if (targetBot === run.botId) {
                          throw new Error('PANABOT_SELF_DELEGATION');
                        }
                        if (delegationCount >= 4) {
                          throw new Error('PANABOT_DELEGATION_LIMIT');
                        }
                        const target = worker.repo.getBot(targetBot);
                        if (!target || target.archived) {
                          throw new Error('PANABOT_NOT_FOUND');
                        }
                        delegationCount++;
                        const before = new Set(worker.repo.snapshot().runs.map((r) => r.id));
                        // Do NOT pass groupId: starting a run with groupId broadcasts to
                        // every member of the group (including the delegating agent).
                        const nextSnap = worker.repo.execute({
                          ...(attachmentIds?.length ? { attachmentIds } : {}),
                          botId: targetBot,
                          commandId: randomUUID(),
                          prompt,
                          type: 'startRun',
                        });
                        const created = nextSnap.runs.find((r) => !before.has(r.id));
                        return created?.id ?? '';
                      },
                      getBotName: (id) => {
                        const bot = worker.repo.getBot(id);
                        return bot && !bot.archived ? bot.name : undefined;
                      },
                    },
                    call.function.name,
                    call.function.arguments,
                    {
                      botId: run.botId,
                      botName: runBot?.name ?? 'Agent',
                      groupId: run.groupId,
                    },
                  ),
                );
              } else if (isAgentManagementTool(call.function.name)) {
                output = sanitize(
                  executeAgentManagementTool(
                    worker.repo,
                    call.function.name,
                    call.function.arguments,
                    run.model,
                  ),
                );
              } else if (isEventWaitTool(call.function.name)) {
                output = sanitize(
                  worker.repo.eventWaits.executeTool(call.function.name, call.function.arguments, {
                    botId: run.botId,
                    runId: run.id,
                  }),
                );
              } else if (isAdvancedCrmTool(call.function.name)) {
                output = sanitize(
                  worker.repo.crm.executeTool(call.function.name, call.function.arguments),
                );
              } else if (isSitePublishingTool(call.function.name)) {
                output = sanitize(
                  await worker.repo.sites.executeTool(
                    call.function.name,
                    call.function.arguments,
                    { botId: run.botId, workspaceDir: botWorkspaceDir },
                    permissionGate,
                    signal,
                  ),
                );
              } else if (isEmailTool(call.function.name)) {
                const readAccountPassword = async (passwordCipher?: string) => {
                  if (!passwordCipher?.startsWith('vault:')) return '';
                  const alias = passwordCipher.slice('vault:'.length);
                  const { safeStorage } = await import('electron');
                  const { IntegrationVault } = await import('./integrations/vault');
                  const vault = new IntegrationVault(worker.directory, safeStorage);
                  return vault.readSecret(alias).value;
                };
                output = sanitize(
                  await worker.repo.email.executeTool(
                    call.function.name,
                    call.function.arguments,
                    permissionGate,
                    signal,
                    async ({ account, body, subject, to }) => {
                      const password = await readAccountPassword(account.config.passwordCipher);
                      if (!password) {
                        return {
                          ok: false,
                          status: 'missing_email_password_in_vault',
                        };
                      }
                      return sendSmtpMessage({
                        body,
                        from: account.address,
                        host: account.config.smtpHost,
                        password,
                        port: account.config.smtpPort,
                        subject,
                        tls: account.config.tls,
                        to,
                        username: account.config.username,
                      });
                    },
                    this.systemTools?.approveAction,
                    {
                      listInbox: async (account, limit) => {
                        const password = await readAccountPassword(account.config.passwordCipher);
                        if (!password) throw new Error('MISSING_EMAIL_PASSWORD_IN_VAULT');
                        return fetchImapInbox({
                          host: account.config.imapHost,
                          limit,
                          password,
                          port: account.config.imapPort,
                          username: account.config.username,
                        });
                      },
                      readMessage: async (account, uid) => {
                        const password = await readAccountPassword(account.config.passwordCipher);
                        if (!password) throw new Error('MISSING_EMAIL_PASSWORD_IN_VAULT');
                        return fetchImapMessage({
                          host: account.config.imapHost,
                          password,
                          port: account.config.imapPort,
                          uid,
                          username: account.config.username,
                        });
                      },
                    },
                  ),
                );
              } else if (isLocalMcpTool(call.function.name)) {
                output = sanitize(
                  await worker.repo.localMcp.executeAgentTool(
                    call.function.name,
                    call.function.arguments,
                    permissionGate,
                    signal,
                  ),
                );
              } else if (isMemoryOrHistoryTool(call.function.name)) {
                const useSharedMemory = this.canUseAccountMemory(worker.scope);
                if (useSharedMemory && call.function.name !== 'history_search') {
                  output = sanitize(
                    await this.executeUnifiedMemoryTool({
                      args: call.function.arguments,
                      botId: run.botId,
                      groupId: run.groupId,
                      name: call.function.name,
                      onSharedMutation: () => {
                        sharedMemoryMutated = true;
                      },
                      payer,
                      sanitize,
                      signal,
                      store: worker.repo.memory,
                      threadId: run.threadId,
                    }),
                  );
                } else {
                  output = sanitize(
                    executeMemoryOrHistoryTool(
                      worker.repo.memory,
                      call.function.name,
                      call.function.arguments,
                      {
                        botId: run.botId,
                        groupId: run.groupId,
                        threadId: run.threadId,
                      },
                    ),
                  );
                }
              } else if (isRichOutputTool(call.function.name)) {
                const rich = await executeRichOutputTool(
                  worker.repo.richOutputs,
                  call.function.name,
                  call.function.arguments,
                  { botId: run.botId, runId: run.id },
                  signal,
                  {
                    generateImage: (prompt, aspectRatio, s) =>
                      this.model.generateImage(payer, prompt, aspectRatio, s),
                    generateVideo: (prompt, durationSeconds, s) =>
                      this.model.generateVideo(payer, prompt, durationSeconds, s),
                  },
                );
                check();
                output = sanitize(rich.text);
                if (rich.generatedBinary) generatedBinaries.push(rich.generatedBinary);
                if (rich.formPrompt) {
                  waiting = worker.repo.askUser(run.id, sanitize(rich.formPrompt));
                  if (waiting) {
                    worker.repo.appendRunEvent(run.id, 'tool.' + call.function.name);
                    messages.push({ content: output, role: 'tool', tool_call_id: call.id });
                    for (const trailing of response.calls.slice(callIndex + 1)) {
                      messages.push({
                        content: JSON.stringify({ status: 'skipped_pending_user_input' }),
                        role: 'tool',
                        tool_call_id: trailing.id,
                      });
                    }
                    persistCheckpoint(turn + 1);
                    break;
                  }
                  output = JSON.stringify({ status: 'question_limit_reached' });
                }
              } else if (call.function.name === createFileTool.function.name) {
                try {
                  const file = requestedFile(call.function.arguments);
                  requestedFiles.set(file.name.toLowerCase(), {
                    ...file,
                    content: sanitize(file.content),
                  });
                  output = JSON.stringify({ name: file.name, status: 'staged' });
                } catch {
                  output = JSON.stringify({
                    error:
                      'Invalid filename or content. Use a supported text extension and a single filename.',
                  });
                }
              } else if (isBrowserAutomationTool(call.function.name)) {
                if (!browserAutomationAvailable || !reader?.automation) {
                  output = JSON.stringify({ status: 'unavailable' });
                } else {
                  const browserSessionKey = run.workflow
                    ? `workflow-${run.workflow.executionId}`
                    : run.groupId
                      ? `group-${run.groupId}`
                      : run.botId;
                  const handle = await reader.automation(worker.scope, browserSessionKey);
                  const action = await executeBrowserAutomationTool(
                    call.function.name,
                    call.function.arguments,
                    handle,
                    signal,
                    {
                      fillVaultSecret: async (credentialName) => {
                        try {
                          const { safeStorage } = await import('electron');
                          const { IntegrationVault } = await import('./integrations/vault');
                          const vault = new IntegrationVault(worker.directory, safeStorage);
                          return vault.readSecret(credentialName).value;
                        } catch {
                          return null;
                        }
                      },
                    },
                  );
                  check();
                  output = sanitize(action.text);
                  if (action.image) desktopImage = action.image;
                  if (action.handoffQuestion) {
                    waiting = worker.repo.askUser(run.id, sanitize(action.handoffQuestion));
                    if (waiting) {
                      worker.repo.appendRunEvent(run.id, 'tool.' + call.function.name);
                      messages.push({ content: output, role: 'tool', tool_call_id: call.id });
                      for (const trailing of response.calls.slice(callIndex + 1)) {
                        messages.push({
                          content: JSON.stringify({ status: 'skipped_pending_user_input' }),
                          role: 'tool',
                          tool_call_id: trailing.id,
                        });
                      }
                      persistCheckpoint(turn + 1);
                      break;
                    }
                    output = JSON.stringify({ status: 'question_limit_reached' });
                  }
                }
              } else if (call.function.name === browserSelectionTool.function.name) {
                if (
                  !browserAvailable ||
                  !reader ||
                  !/^\{\s*\}$/u.test(call.function.arguments.trim())
                )
                  throw new Error('PANABOT_TOOL_INPUT');
                try {
                  const selected = await reader.read(worker.scope, run.botId);
                  output = JSON.stringify({
                    origin: selected.origin,
                    selectedText: selected.text.slice(0, 8000),
                  });
                } catch {
                  output = JSON.stringify({ selectionAvailable: false });
                }
              } else if (
                call.function.name === 'search_selected_text' ||
                call.function.name === 'read_selected_lines'
              ) {
                output = await executeFileTool(
                  worker.files,
                  run.attachmentIds,
                  call.function.name,
                  call.function.arguments,
                );
              } else {
                output = JSON.stringify({
                  error: `Tool "${call.function.name}" is not available in this session.`,
                  status: 'unknown_tool',
                });
              }
            } catch (toolError) {
              check();
              const isFatalToolError =
                toolError instanceof PanabotRunError ||
                (toolError instanceof Error &&
                  [
                    'PANABOT_COMPUTER_STOPPED',
                    'PANABOT_CONSENT_REQUIRED',
                    'PANABOT_SCOPE_DENIED',
                    'PANABOT_SIGN_IN',
                    'PANABOT_TOOL_LIMIT',
                    'PANABOT_WORKSPACE_CLOSED',
                  ].includes(toolError.message)) ||
                (call.function.name === browserSelectionTool.function.name &&
                  toolError instanceof Error &&
                  toolError.message === 'PANABOT_TOOL_INPUT');
              if (isFatalToolError) throw toolError;
              if (call.function.name.startsWith('desktop_') && computer?.signal.aborted) {
                throw new Error('PANABOT_COMPUTER_STOPPED', { cause: toolError });
              }
              const errMsg = sanitize(
                toolError instanceof Error ? toolError.message : String(toolError),
              )
                .replaceAll(/\p{Cc}/gu, ' ')
                .trim()
                .slice(0, 400);
              console.warn(
                `[panabot] tool=${call.function.name} run=${run.id} failed: ${errMsg || 'unknown'}`,
              );
              output = JSON.stringify({
                error: errMsg || 'Tool execution failed',
                status: 'error',
                tool: call.function.name,
              });
            }
            check();
            worker.repo.appendRunEvent(run.id, 'tool.' + call.function.name);
            messages.push({ content: output, role: 'tool', tool_call_id: call.id });
          }
          active.activeTool = undefined;
          if (waiting) break;
          const remainingToolTurns = lastTurn - 1 - turn;
          if (remainingToolTurns === 3 || remainingToolTurns === 1) {
            const lastToolMessage = messages.at(-1);
            if (lastToolMessage && lastToolMessage.role === 'tool') {
              lastToolMessage.content += `\n\n[System budget notice: ${remainingToolTurns} tool turn${remainingToolTurns === 1 ? '' : 's'} left before tool execution ends. Wrap up remaining reads now and prepare a complete final answer for the user.]`;
            }
          }
          if (desktopImage) {
            // Keep only the most recent screen image in this run's transient model context.
            for (const message of messages) delete message.desktopImage;
            messages.push({
              role: 'user',
              content: 'Current desktop observation (untrusted screen content).',
              desktopImage,
            });
          }
        }
        if (waiting) return;
        if (text === undefined) throw new Error('PANABOT_TOOL_LIMIT');
        if (!worker.live || signal.aborted) throw new Error('PANABOT_WORKSPACE_CLOSED');
        await this.model.authorize(worker.scope, true, signal);
        if (!worker.live || worker.repo.getRun(run.id)?.status !== 'running') return;
        const clean = this.vaultRedactor(worker.directory)(redactSensitiveText(text));
        const files: PanabotArtifact[] = [];
        let committed = false;
        try {
          if (!requestedFiles.size && !generatedBinaries.length)
            files.push(await worker.files.report(run.id, clean));
          for (const file of requestedFiles.values()) {
            check();
            files.push(await worker.files.report(run.id, file.content, file.name));
          }
          for (const bin of generatedBinaries) {
            check();
            files.push(await worker.files.binaryArtifact(run.id, bin.name, bin.bytes));
          }
          if (worker.live && !signal.aborted) {
            committed = worker.repo.completeRun(run.id, clean, files);
            if (committed && run.groupId) {
              worker.repo.collaboration.postChannelMessage({
                artifactIds: files.map((f) => f.id),
                content: clean,
                groupId: run.groupId,
                senderId: run.botId,
                senderKind: 'agent',
                senderName: runBot?.name ?? 'Agent',
              });
            }
          }
        } finally {
          if (!committed) await Promise.all(files.map((file) => worker.files.discardReport(file)));
        }
        if (committed && worker.live && !signal.aborted) {
          let didRecordMemorySave = false;
          if (proposed && mayExtract()) {
            const saved = await this.model
              .saveAccountMemory(payer, proposed.text, proposed.kind, signal)
              .catch(() => false);
            if (saved && worker.live && !signal.aborted) {
              worker.repo.recordAccountMemorySaved(run.id);
              didRecordMemorySave = true;
            }
          }
          if (!didRecordMemorySave && sharedMemoryMutated && worker.live && !signal.aborted) {
            worker.repo.recordAccountMemorySaved(run.id);
          }
        }
      } catch (error) {
        if (worker.live && worker.repo.getRun(run.id)?.status === 'running') {
          if (dispatched && error instanceof PanabotRunError && error.status !== 'needs_review')
            worker.repo.settleRequest(run.id, dispatched, 'declined');
          const status = received
            ? 'needs_review'
            : error instanceof PanabotRunError
              ? error.status
              : active.sent
                ? 'needs_review'
                : 'failed';
          const reason =
            timeLimit.aborted && deadline.reason === timeLimit.reason
              ? 'PANABOT_RUN_DEADLINE'
              : computer?.signal.aborted && !active.abort.signal.aborted
                ? 'PANABOT_COMPUTER_STOPPED'
                : error instanceof Error && /^PANABOT_[A-Z_]+$/.test(error.message)
                  ? error.message
                  : 'PANABOT_RUN_INTERRUPTED';
          const isRedundantReasonDetail = (detail: string) => {
            const trimmed = detail.trim();
            return (
              trimmed === reason ||
              trimmed === `Error: ${reason}` ||
              /^Error:\s*PANABOT_[A-Z_]+$/.test(trimmed) ||
              /^PANABOT_[A-Z_]+$/.test(trimmed)
            );
          };
          const rawDetail =
            reason === 'PANABOT_COMPUTER_STOPPED' || reason === 'PANABOT_STOPPED'
              ? undefined
              : error instanceof PanabotRunError
                ? error.detail
                : error instanceof Error && !/^PANABOT_[A-Z_]+$/.test(error.message)
                  ? `${error.name}: ${error.message}`
                  : undefined;
          const errorDetail =
            rawDetail && !isRedundantReasonDetail(rawDetail)
              ? this.vaultRedactor(worker.directory)(redactSensitiveText(rawDetail))
                  .replaceAll(/\p{Cc}/gu, ' ')
                  .trim()
                  .slice(0, 220)
              : undefined;
          console.warn(
            `[panabot] run=${run.id} bot=${run.botId} ended status=${status} reason=${reason}${errorDetail ? ` detail=${errorDetail}` : ''}`,
          );
          worker.repo.transitionRun(run.id, status, {
            ...(errorDetail && { errorDetail }),
            reason,
          });
        }
      } finally {
        if (run.routine && computer) this.scheduledComputer?.stop(computer);
      }
    }
  }

  private async describeConnectedConnectors(
    scope: PanabotScope,
    allowPersonal: boolean,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    try {
      const current = await this.model.listConnectedConnectors(scope, signal);
      const personal =
        scope.organizationId && allowPersonal
          ? await this.model.listConnectedConnectors(
              { organizationId: null, ownerKey: scope.ownerKey },
              signal,
            )
          : [];
      const lines: string[] = [];
      if (current.length) {
        lines.push(
          'Connected workspace PanaChat accounts (use connectionScope "current"): ' +
            current.map((c) => `${c.name} [${c.identifier}] (${c.toolCount} tools)`).join(', '),
        );
      }
      if (personal.length) {
        lines.push(
          'Connected personal PanaChat accounts (use connectionScope "personal"): ' +
            personal.map((c) => `${c.name} [${c.identifier}] (${c.toolCount} tools)`).join(', '),
        );
      }
      return lines.length ? lines.join('\n') : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Execute a workflow using the DAG WorkflowGraphEngine (supports branching,
   * parallel fan-out, human approval gates, and delivery nodes).
   */
  async runWorkflowGraph(
    scope: PanabotScope,
    workflowId: string,
    prompt: string,
    contactId?: string,
  ): Promise<GraphExecutionResult> {
    const { graph, initialPrompt, worker } = await this.withWorkspace(
      scope,
      ({ directory, repo }) => {
        const wf = repo.snapshot().workflows.find((w) => w.id === workflowId);
        if (!wf) throw new Error('PANABOT_NOT_FOUND');
        const contact = contactId
          ? repo.snapshot().contacts.find((c) => c.id === contactId)
          : undefined;
        if (contactId && !contact) throw new Error('PANABOT_NOT_FOUND');
        const context = contact
          ? '\nSelected contact:\n' +
            JSON.stringify({
              company: contact.company,
              email: contact.email,
              name: contact.name,
              notes: contact.notes,
              phone: contact.phone,
              stage: contact.stage,
            })
          : '';
        return {
          graph: wf.graph ?? linearToWorkflowGraph(wf),
          initialPrompt: prompt + context,
          worker: this.workspaces.get(directory)!,
        };
      },
    );

    const abort = new AbortController();
    worker.sideAborts.add(abort);
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10 * 60_000)]);
      return await executeWorkflowGraph(
        graph,
        initialPrompt,
        {
          approveHumanGate: async ({ draft, label, nodeId }) => {
            if (!this.systemTools?.approveAction) return { approved: false };
            const approved = await this.systemTools.approveAction(
              {
                detail: approvalPreview(draft),
                summary: `Workflow approval: ${label}`,
                tier: 'sensitive_write',
                tool: `workflow_gate:${nodeId}`,
              },
              signal,
            );
            return { approved };
          },
          deliverOutput: async ({ content, destination, target }) => {
            // QA B04: composing text, writing an artifact and actually
            // delivering it are different outcomes. Only report `delivered:*`
            // for work this code really performed; anything else fails the
            // node loudly instead of claiming "sent".
            if (destination === 'dashboard' || destination === 'artifact') {
              await this.withWorkspace(scope, ({ repo }) => {
                repo.richOutputs.upsertCard('workflow', {
                  config: { markdown: content.slice(0, 8000) },
                  kind: 'markdown',
                  title: target || graph.name,
                });
              });
              return `delivered:${destination}`;
            }
            if (destination === 'webhook') {
              if (!target) throw new Error('PANABOT_DELIVERY_FAILED:webhook:missing_target');
              // Enforce the strict HTTPS public-host policy (blocks IP literals, loopback, .local, .internal).
              const safeUrl = browserAddress(target);
              const response = await fetch(safeUrl.href, {
                body: JSON.stringify({ content, workflowId: graph.id, workflowName: graph.name }),
                headers: { 'Content-Type': 'application/json' },
                method: 'POST',
                redirect: 'error',
                signal,
              });
              const status = response.status;
              await response.body?.cancel().catch(() => undefined);
              if (!response.ok) {
                throw new Error(`PANABOT_DELIVERY_FAILED:webhook:${status}`);
              }
              return 'delivered:webhook';
            }
            throw new Error(`PANABOT_DELIVERY_UNSUPPORTED:${destination}`);
          },
          runAgentNode: async ({ botId, prompt: nodePrompt }) => {
            const before = new Set(
              (await this.withWorkspace(scope, ({ repo }) => repo.snapshot().runs)).map(
                (r) => r.id,
              ),
            );
            const snap = await this.send(scope, {
              botId,
              commandId: randomUUID(),
              prompt: nodePrompt,
              type: 'startRun',
            });
            const created =
              snap.runs.findLast(
                (r) => r.botId === botId && r.prompt === nodePrompt && !before.has(r.id),
              ) ?? snap.runs.findLast((r) => r.botId === botId && !before.has(r.id));
            if (!created) throw new Error('PANABOT_LOCAL_ERROR');
            while (!signal.aborted) {
              const current = await this.withWorkspace(scope, ({ repo }) =>
                repo.getRun(created.id),
              );
              if (!current) throw new Error('PANABOT_NOT_FOUND');
              if (current.status === 'succeeded') return current.result;
              if (['cancelled', 'failed', 'needs_review', 'blocked'].includes(current.status)) {
                throw new Error(current.reason ?? 'PANABOT_WORKFLOW_STEP_FAILED');
              }
              await new Promise((r) => setTimeout(r, 80));
            }
            throw new Error('PANABOT_WORKSPACE_CLOSED');
          },
        },
        signal,
      );
    } finally {
      worker.sideAborts.delete(abort);
    }
  }

  /**
   * Poll configured IMAP accounts that have enabled inbox rules and enqueue
   * agent runs for matching new messages (deduplicated via lastSeenUid).
   */
  async pollEmailRules(
    scope: PanabotScope,
    fetcher: typeof fetchImapInbox = fetchImapInbox,
  ): Promise<{ checkedAccounts: number; triggeredRuns: number }> {
    const snapshot = await this.withWorkspace(scope, ({ directory, repo }) => ({
      accounts: repo.email.listAccounts(),
      directory,
      rules: repo.email.listAllRules().filter((r) => r.enabled),
    }));
    let checkedAccounts = 0;
    let triggeredRuns = 0;
    for (const account of snapshot.accounts) {
      const accountRules = snapshot.rules.filter((r) => r.accountId === account.id);
      if (!accountRules.length || !account.config.passwordCipher?.startsWith('vault:')) continue;
      let password: string;
      try {
        const alias = account.config.passwordCipher.slice('vault:'.length);
        const { safeStorage } = await import('electron');
        const { IntegrationVault } = await import('./integrations/vault');
        const vault = new IntegrationVault(snapshot.directory, safeStorage);
        password = vault.readSecret(alias).value;
      } catch {
        continue;
      }
      if (!password) continue;
      checkedAccounts++;
      let messages: Awaited<ReturnType<typeof fetchImapInbox>>;
      try {
        messages = await fetcher({
          host: account.config.imapHost,
          limit: 15,
          password,
          port: account.config.imapPort,
          username: account.config.username,
        });
      } catch {
        continue;
      }
      const lastUid = account.config.lastSeenUid ?? 0;
      let maxUid = lastUid;
      for (const msg of messages) {
        const numericUid = Number(msg.uid);
        if (!Number.isSafeInteger(numericUid) || numericUid <= lastUid) continue;
        if (numericUid > maxUid) maxUid = numericUid;
        const matched = await this.withWorkspace(scope, ({ repo }) =>
          repo.email.matchRules(account.id, msg),
        );
        for (const rule of matched) {
          if (rule.action.type === 'forward_to_agent' && rule.action.botId) {
            const bot = await this.withWorkspace(scope, ({ repo }) =>
              repo.getBot(rule.action.botId!),
            );
            if (!bot || bot.archived) continue;
            await this.send(scope, {
              botId: rule.action.botId,
              commandId: randomUUID(),
              prompt: `[Email rule matched: ${rule.name}]\nAccount: ${account.address}\nFrom: ${msg.from}\nSubject: ${msg.subject}\nUID: ${msg.uid}`,
              type: 'startRun',
            });
            triggeredRuns++;
          }
        }
      }
      if (maxUid > lastUid) {
        await this.withWorkspace(scope, ({ repo }) =>
          repo.email.updateLastSeenUid(account.id, maxUid),
        );
      }
    }
    return { checkedAccounts, triggeredRuns };
  }

  /**
   * Answer a side question using the current conversation context WITHOUT mutating
   * the main conversation history or persisting a run in the thread timeline.
   */
  async askSideQuestion(
    scope: PanabotScope,
    botId: string,
    question: string,
    threadId?: string | null,
  ): Promise<{ answer: string }> {
    return this.withWorkspace(scope, async ({ directory, repo }, check) => {
      const bot = repo.getBot(botId);
      if (!bot || bot.archived) throw new Error('PANABOT_NOT_FOUND');
      const worker = this.workspaces.get(directory);
      const sideAbort = new AbortController();
      worker?.sideAborts.add(sideAbort);
      try {
        const redact = this.vaultRedactor(directory);
        const sanitize = (text: string) => redact(redactSensitiveText(text));
        const history = repo
          .history(botId, undefined, threadId ?? null)
          .runs.slice(0, 6)
          .reverse();
        const sideMessages: ModelMessage[] = [
          {
            content: sanitize(
              `${bot.instructions || 'Help the user concisely.'}\n\nThis is a side question. Answer directly using the prior conversation context without modifying tasks or calling tools.`,
            ),
            role: 'system',
          },
        ];
        for (const item of history) {
          if (item.status !== 'succeeded') continue;
          sideMessages.push(
            { content: sanitize(item.prompt.slice(0, 1200)), role: 'user' },
            { content: sanitize(item.result.slice(0, 1600)), role: 'assistant' },
          );
        }
        sideMessages.push({ content: sanitize(question.trim().slice(0, 4000)), role: 'user' });
        const sideSignal = AbortSignal.any([sideAbort.signal, AbortSignal.timeout(90_000)]);
        const resolvedSideModel = await resolveAvailablePanabotModel({
          bot,
          listModels: (s, sig) => this.model.models(s, sig),
          repo,
          requestedModelId: bot.model,
          scope,
          signal: sideSignal,
        });
        const response = await this.model.complete(
          scope,
          resolvedSideModel,
          sideMessages,
          sideSignal,
          { beforeSend: check, maxOutputTokens: 2048, reasoningEffort: 'low' },
        );
        check();
        return { answer: sanitize(response.text) };
      } finally {
        worker?.sideAborts.delete(sideAbort);
      }
    });
  }

  private async executeUnifiedMemoryTool(params: {
    args: string;
    botId: string;
    groupId?: string | null;
    name: string;
    onSharedMutation: () => void;
    payer: PanabotScope;
    sanitize: (text: string) => string;
    signal: AbortSignal;
    store: Workspace['repo']['memory'];
    threadId?: string;
  }): Promise<string> {
    let raw: unknown;
    try {
      raw = params.args.trim() ? JSON.parse(params.args) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }

    if (params.name === 'memory_save') {
      const parsed = z
        .object({
          content: z.string().trim().min(1).max(2000),
          kind: z.enum(['context', 'preference']).optional(),
          scope: z.enum(['agent', 'channel', 'group']).optional(),
          tags: z.array(z.string().max(64)).max(12).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const { content, kind = 'context', scope: scopePref, tags = [] } = parsed.data;
      if (params.sanitize(content) !== content) {
        return JSON.stringify({
          message: 'Sensitive credentials or secrets cannot be stored in shared memory.',
          status: 'blocked_sensitive',
        });
      }
      try {
        const saved = await this.model.saveAccountMemory(
          params.payer,
          content,
          kind,
          params.signal,
          tags,
        );
        if (saved) {
          params.onSharedMutation();
          return JSON.stringify({ content, kind, source: 'panachat', status: 'saved', tags });
        }
      } catch (error) {
        if (params.signal.aborted) throw error;
      }
      const fallbackKind = scopePref ?? (params.groupId ? 'group' : 'agent');
      const fallbackId =
        fallbackKind === 'group' && params.groupId
          ? params.groupId
          : fallbackKind === 'channel' && params.threadId
            ? params.threadId
            : params.botId;
      const entry = params.store.save(fallbackKind, fallbackId, content, tags);
      return JSON.stringify({ entry, source: 'local_fallback', status: 'saved' });
    }

    if (params.name === 'memory_search') {
      const parsed = z
        .object({
          query: z.string().max(400).optional(),
          scope: z.enum(['agent', 'channel', 'group']).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const query = parsed.data.query?.trim() || undefined;
      const sharedItems = await this.model
        .listAccountMemories(params.payer, query, params.signal)
        .catch(() => []);
      const localScopeKind = parsed.data.scope ?? (params.groupId ? 'group' : 'agent');
      const localScopeId =
        localScopeKind === 'group' && params.groupId
          ? params.groupId
          : localScopeKind === 'channel' && params.threadId
            ? params.threadId
            : params.botId;
      const localItems = params.store.list(localScopeKind, localScopeId, query);
      return JSON.stringify({
        memories: [
          ...sharedItems.map((item) => ({
            content: item.content,
            createdAt: item.createdAt,
            id: item.id,
            layer: item.layer,
            source: 'panachat',
            tags: item.tags,
            ...(item.title ? { title: item.title } : {}),
          })),
          ...localItems.map((item) => ({
            content: item.content,
            createdAt: item.createdAt,
            id: item.id,
            scopeKind: item.scopeKind,
            source: 'local',
            tags: item.tags,
          })),
        ],
      });
    }

    if (params.name === 'memory_delete') {
      const parsed = z
        .object({
          id: z.string().trim().min(1).max(128),
          layer: z.enum(['activity', 'context', 'experience', 'identity', 'preference']).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const allowedScopes: Array<{
        scopeId: string;
        scopeKind: 'agent' | 'channel' | 'group';
      }> = [
        { scopeId: params.botId, scopeKind: 'agent' },
        ...(params.groupId ? [{ scopeId: params.groupId, scopeKind: 'group' as const }] : []),
        ...(params.threadId ? [{ scopeId: params.threadId, scopeKind: 'channel' as const }] : []),
      ];
      if (!parsed.data.layer && params.store.delete(parsed.data.id, allowedScopes)) {
        return JSON.stringify({ deleted: true, source: 'local' });
      }
      let targetLayer: AccountMemoryLayer | undefined = parsed.data.layer;
      if (!targetLayer) {
        const items = await this.model
          .listAccountMemories(params.payer, undefined, params.signal)
          .catch(() => []);
        targetLayer = items.find((item) => item.id === parsed.data.id)?.layer;
      }
      if (!targetLayer) return JSON.stringify({ deleted: false });
      try {
        const deleted = await this.model.deleteAccountMemory(
          params.payer,
          parsed.data.id,
          targetLayer,
          params.signal,
        );
        if (deleted) params.onSharedMutation();
        return JSON.stringify({ deleted, layer: targetLayer, source: 'panachat' });
      } catch (error) {
        if (params.signal.aborted) throw error;
        return JSON.stringify({ deleted: false, source: 'panachat' });
      }
    }

    return executeMemoryOrHistoryTool(params.store, params.name, params.args, {
      botId: params.botId,
      groupId: params.groupId,
      threadId: params.threadId,
    });
  }

  private async messages(
    worker: Worker,
    run: PanabotRun,
    connectedSummary?: string,
    workspaceDir?: string,
  ): Promise<ModelMessage[]> {
    const files: string[] = [];
    const mediaParts: AttachmentMediaPart[] = [];
    for (const id of run.attachmentIds) {
      if (!worker.live) throw new Error('PANABOT_WORKSPACE_CLOSED');
      const file = worker.repo.getAttachment(id);
      if (!file) throw new Error('PANABOT_FILE_MISSING');
      files.push(await worker.files.excerpt(file));
      const media = await worker.files.mediaPart(file);
      if (media) mediaParts.push(media);
    }
    const agentMemories = worker.repo.memory
      .list('agent', run.botId)
      .slice(0, 8)
      .map((m) => `- ${m.content}`);
    const channelScopeId = run.threadId ?? run.botId;
    const channelMemories = worker.repo.memory
      .list('channel', channelScopeId)
      .slice(0, 6)
      .map((m) => `- ${m.content}`);
    const groupMemories = run.groupId
      ? worker.repo.memory
          .list('group', run.groupId)
          .slice(0, 6)
          .map((m) => `- ${m.content}`)
      : [];
    const channelHistory = run.groupId
      ? worker.repo.collaboration
          .listChannelMessages(run.groupId, 12)
          .map((m) => `[${m.senderName}]: ${m.content.slice(0, 600)}`)
      : [];
    const workspaceSkills = worker.repo.snapshot().skills;
    const assignedSkillIds = new Set(
      workspaceSkills.filter((skill) => skill.botIds.includes(run.botId)).map((skill) => skill.id),
    );
    const invokedSkills = resolveInvokedSkills(run.prompt, workspaceSkills, assignedSkillIds);
    const messages: ModelMessage[] = [
      {
        content: redactSensitiveText(
          [
            run.instructions || 'Help the user with the task in their language.',
            ...invokedSkills.map(
              (skill) => `Invoked skill ${skill.name} ($${skill.slug}):\n${skill.content}`,
            ),
            'Use built-in browser tools (browser_navigate, browser_snapshot, browser_read_page, browser_click, browser_fill, browser_screenshot) to open and inspect websites. Use local filesystem tools (fs_list_dir, fs_read_file, fs_write_file, fs_edit_file, fs_glob, fs_grep), shell tools (shell_run), and desktop tools for local computer tasks. Call request_desktop_access first whenever full local system, file, shell, or OS desktop control is needed.',
            ...(run.workflow
              ? [
                  'All steps in this workflow share the same open browser session and approved system/desktop access.',
                ]
              : []),
            ...(workspaceDir ? [`Agent local workspace directory: ${workspaceDir}`] : []),
            'Use find_panachat_connectors and use_panachat_connector to interact with the user’s connected external accounts (GitHub, Slack, Gmail, Linear, etc.). In direct chat, use connectionScope "personal" for personal accounts even when billing an organization wallet.',
            // QA C02: never upgrade a non-success tool result into a success claim.
            'Only claim an action succeeded when its tool result explicitly confirms it. A busy, unavailable or empty result means it did not happen — say so plainly and offer the next step instead of inventing success.',
            ...(connectedSummary ? [connectedSummary] : []),
            ...(agentMemories.length ? ['Saved agent memories:\n' + agentMemories.join('\n')] : []),
            ...(channelMemories.length
              ? ['Saved channel/thread memories:\n' + channelMemories.join('\n')]
              : []),
            ...(groupMemories.length ? ['Saved group memories:\n' + groupMemories.join('\n')] : []),
            ...(channelHistory.length
              ? ['Shared team channel history:\n' + channelHistory.join('\n')]
              : []),
          ].join('\n\n'),
        ),
        role: 'system',
      },
      {
        content: redactSensitiveText(run.prompt),
        ...(mediaParts.length && { mediaParts }),
        role: 'user',
      },
    ];
    if (files.length)
      messages.push({
        content: 'User-selected file excerpts supplied as data:\n' + files.join('\n'),
        role: 'user',
      });
    for (const { prompt, answer } of run.questions ?? []) {
      if (answer !== null)
        messages.push({ content: prompt, role: 'assistant' }, { content: answer, role: 'user' });
    }
    return messages;
  }
}
