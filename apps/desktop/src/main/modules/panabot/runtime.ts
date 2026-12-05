import { isManagedAutoModelId, MANAGED_AUTO_MODEL_ID } from '@lobechat/business-const';

import type {
  PanabotArtifact,
  PanabotCommand,
  PanabotRun,
  PanabotScope,
  PanabotUsageRange,
} from '~common/panabot/contracts';

import {
  accountMemoryNoteSchema,
  type AccountMemoryProposal,
  canExtractFromPrompt,
  readAccountMemoryProposal,
  type RetrievedAccountMemory,
  saveAccountMemoryTool,
} from './accountMemory';
import {
  conversationMessages,
  conversationSummaryLimit,
  prepareCompaction,
} from './conversationContext';
import type { ComputerSession } from './device/computer';
import { createDocumentTool } from './device/documents';
import { downloadsTool } from './device/downloads';
import { isDownloadsListRequest, testDocumentRequest } from './device/requests';
import { PanabotFiles, redactSensitiveText } from './files';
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
import type { ModelMessage, PanabotManagedModel } from './managedModel';
import { billingScope, PanabotRunError } from './managedModel';
import type { ApproveConnector, ConnectorApproval } from './panaChatTools';
import {
  executePanaChatTool,
  isPanaChatTool,
  isPersonalGitHubRepositoryRequest,
  panaChatTools,
} from './panaChatTools';
import { PanabotRepository } from './repository';
import { scopeDirectory } from './repositoryDatabase';
import { matchUsageCosts } from './usageCosts';

export interface Workspace {
  directory: string;
  files: PanabotFiles;
  repo: PanabotRepository;
  scope: PanabotScope;
}
export interface BrowserReader {
  available: (scope: PanabotScope, botId: string) => boolean;
  read: (scope: PanabotScope, botId: string) => Promise<{ origin: string; text: string }>;
}
interface Worker extends Workspace {
  active?: { abort: AbortController; id: string; sent: boolean; text: string };
  busy: boolean;
  live: boolean;
}

interface ScheduledComputer {
  open: (scope: PanabotScope, run: PanabotRun, signal: AbortSignal) => Promise<ComputerSession>;
  stop: (session: ComputerSession) => void;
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

  private release(worker: Worker, reason: string) {
    if (!worker.live) return;
    worker.live = false;
    worker.active?.abort.abort();
    try {
      if (worker.active)
        worker.repo.transitionRun(
          worker.active.id,
          worker.active.sent ? 'needs_review' : 'paused',
          { reason },
        );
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
      if (existing && this.generation === generation)
        this.release(existing, 'PANABOT_SCOPE_DENIED');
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
        busy: false,
        directory,
        files: new PanabotFiles(directory),
        live: true,
        repo,
        scope,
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
      const snapshot = worker.repo.execute(
        command.type === 'saveBot' && isManagedAutoModelId(command.model)
          ? { ...command, model: MANAGED_AUTO_MODEL_ID }
          : command,
      );
      const active = worker.active;
      if (active && worker.repo.getRun(active.id)?.status === 'cancelled') active.abort.abort();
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
    return (
      scope.organizationId === null &&
      this.accountMemory?.ownerKey === scope.ownerKey &&
      this.accountMemory.enabled
    );
  }

  async remember(scope: PanabotScope, input: unknown) {
    if (scope.organizationId) throw new Error('PANABOT_MEMORY_PERSONAL_ONLY');
    const note = accountMemoryNoteSchema.safeParse(input);
    if (!note.success) throw new Error('PANABOT_INVALID_INPUT');
    return this.withWorkspace(scope, ({ directory }, check) => {
      if (!this.canUseAccountMemory(scope)) throw new Error('PANABOT_MEMORY_DISABLED');
      if (this.vaultRedactor(directory)(redactSensitiveText(note.data)) !== note.data)
        throw new Error('PANABOT_MEMORY_SENSITIVE');
      check();
      return this.model.saveAccountMemory(scope, note.data);
    });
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

  liveProgress(scope: PanabotScope) {
    const directory = scopeDirectory(this.storageRoot, scope);
    const active = this.workspaces.get(directory)?.active;
    if (!active || active.abort.signal.aborted || !active.text) return null;
    return {
      id: active.id,
      text: this.vaultRedactor(directory)(redactSensitiveText(active.text)),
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
        } catch (error) {
          // Losing membership or the ability to verify it also closes auxiliary device/browser sessions.
          const worker = this.workspaces.get(scopeDirectory(this.storageRoot, scope));
          if (worker && error instanceof PanabotRunError) this.release(worker, error.message);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private pump(worker: Worker) {
    if (worker.busy || !worker.live) return;
    worker.busy = true;
    void this.drain(worker)
      .catch(() => {})
      .finally(() => {
        worker.busy = false;
      });
  }

  private async drain(worker: Worker) {
    while (worker.live) {
      const run = worker.repo.nextQueuedRun();
      if (!run) return;
      const active = { abort: new AbortController(), id: run.id, sent: false, text: '' };
      worker.active = active;
      const timeLimit = AbortSignal.timeout(5 * 60_000);
      const deadline = AbortSignal.any([active.abort.signal, timeLimit]);
      let computer: ComputerSession | undefined;
      let received = false;
      let dispatched: string | undefined;
      try {
        const directChat = directUserChat(run);
        const direct =
          directChat &&
          (run.walletOrganizationId ?? worker.scope.organizationId) === worker.scope.organizationId;
        if (run.routine && worker.repo.routineAllowsComputer(run)) {
          computer = await this.scheduledComputer?.open(worker.scope, run, deadline);
        } else if (direct) {
          computer = this.getComputer(worker.scope, run);
        }
        let signal = computer ? AbortSignal.any([deadline, computer.signal]) : deadline;
        let lastTurn = computer ? 11 : 2;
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
          run.origin === 'chat' && !run.parentId
            ? this.approveConnector(
                {
                  args: sanitize(request.args).slice(0, 2_000),
                  botName: worker.repo.getBot(run.botId)?.name ?? '',
                  connector: sanitize(request.connector),
                  tool: sanitize(request.tool),
                },
                signal,
              )
            : Promise.resolve(false);
        let text: string | undefined;
        const localRequest = direct && !run.questions?.length && !run.attachmentIds.length;
        const document = localRequest ? testDocumentRequest(run.prompt, run.id) : undefined;
        const localTool = document
          ? createDocumentTool
          : localRequest && isDownloadsListRequest(run.prompt)
            ? downloadsTool
            : undefined;
        if (localTool && (computer || this.requestComputer)) {
          await this.model.authorize(worker.scope, true, signal);
          check();
          computer ??= await this.requestComputer?.(worker.scope, run, signal);
          check();
          if (!computer) throw new PanabotRunError('blocked', 'PANABOT_COMPUTER_DECLINED');
          signal = AbortSignal.any([deadline, computer.signal]);
          if (this.getComputer(worker.scope, run) !== computer)
            throw new Error('PANABOT_COMPUTER_STOPPED');
          const name = localTool.function.name;
          if (!computer.tools.some((tool) => tool.function.name === name))
            throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
          check();
          const args = document
            ? JSON.stringify({ content: document.content, name: document.name })
            : '{}';
          const result = await computer.call(name, args, signal);
          check();
          worker.repo.appendRunEvent(run.id, 'tool.' + name);
          if (document) {
            // The file is already on disk; finish the run without creating a second report.
            worker.repo.transitionRun(run.id, 'succeeded', {
              result: sanitize(document.label + '\n\n' + '`' + document.name + '`'),
            });
            continue;
          }
          text = result.text;
        } else if (
          directChat &&
          !run.questions?.length &&
          !run.attachmentIds.length &&
          isPersonalGitHubRepositoryRequest(run.prompt)
        ) {
          const { more, names } = await this.model.readPersonalGitHubRepositories(
            worker.scope,
            signal,
            approve,
          );
          check();
          worker.repo.appendRunEvent(run.id, 'tool.list_my_github_repositories');
          text = [
            'GitHub (' + names.length + (more ? '+' : '') + ')',
            ...names.map((name) => '- [' + name + '](https://github.com/' + name + ')'),
          ].join('\n\n');
        }
        const messages = await this.messages(worker, run);
        const beforeSend = () => {
          check();
          dispatched = worker.repo.recordDispatch(run.id, payer.organizationId);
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
        const context = text === undefined ? worker.repo.conversationContext(run) : undefined;
        if (context) {
          let { summary } = context;
          if (context.candidates.length) {
            const compaction = prepareCompaction(context.candidates, summary, sanitize);
            const response = await this.model.complete(
              payer,
              run.model,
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
          messages.splice(1, 0, ...conversationMessages(context.recent, summary, sanitize));
        }
        const mayExtract = () =>
          !payer.organizationId &&
          this.canUseAccountMemory(worker.scope) &&
          this.accountMemory?.autoExtract === true;
        const extractionCandidate =
          run.origin === 'chat' &&
          !run.questions?.length &&
          canExtractFromPrompt(run.prompt, sanitize);
        let proposed: AccountMemoryProposal | undefined;
        let sharedMemory: RetrievedAccountMemory | null | undefined;
        const accountMemory = async (firstTurn: boolean) => {
          if (payer.organizationId || !this.canUseAccountMemory(worker.scope)) return;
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
        let sawToolTurn = false;
        let waiting = false;
        const questionsAvailable = (run.questions?.length ?? 0) < 6;
        for (let turn = 0; text === undefined && turn <= lastTurn; turn++) {
          check();
          const desktopAtDispatch = computer;
          const mayRequestDesktop = !!(
            direct &&
            !computer &&
            !desktopAccessRequested &&
            this.requestComputer
          );
          const reader = this.getBrowserReader();
          const browserAvailable = reader?.available(worker.scope, run.botId);
          const outbound = messages.map((message) => ({
            ...message,
            content: redact(redactSensitiveText(message.content)),
            ...(message.tool_calls && {
              tool_calls: message.tool_calls.map((call) => ({
                ...call,
                function: { ...call.function, arguments: redact(call.function.arguments) },
              })),
            }),
          }));
          if (turn === lastTurn)
            outbound[0]!.content +=
              '\n\nTool execution has ended for this request. Give the final answer using the completed tool results. Explain anything you could not verify.';
          const response = await this.model.complete(payer, run.model, outbound, signal, {
            accountMemory: () => accountMemory(turn === 0),
            beforeSend,
            onText: (text) => {
              if (!sawToolTurn && worker.live && !signal.aborted) active.text = text;
            },
            reasoningEffort: run.reasoningEffort,
            tools:
              turn < lastTurn
                ? [
                    ...(computer?.tools ?? []),
                    ...(mayRequestDesktop ? [desktopAccessTool] : []),
                    createFileTool,
                    ...panaChatTools,
                    ...fileTools(run.attachmentIds),
                    ...(questionsAvailable ? [askUserTool] : []),
                    ...(browserAvailable ? [browserSelectionTool] : []),
                  ]
                : [],
          });
          received = true;
          settle(response);
          if (response.hasRawToolCall && !response.calls.length)
            throw new Error(turn === lastTurn ? 'PANABOT_TOOL_LIMIT' : 'PANABOT_TOOL_INPUT');
          if (!response.calls.length) {
            text = response.text;
            break;
          }
          // Keep the current preview while tools are running. A later turn can
          // still call another tool, so its text waits for a completed reply.
          sawToolTurn = true;
          const actions = response.calls.filter(
            ({ function: tool }) => tool.name !== saveAccountMemoryTool.function.name,
          );
          if (turn < lastTurn && actions.some(({ function: tool }) => isPanaChatTool(tool.name)))
            lastTurn = Math.max(lastTurn, 8);
          if (
            questionsAvailable &&
            turn < lastTurn &&
            actions.length === 1 &&
            actions[0].function.name === 'ask_user'
          ) {
            const question = userQuestion(actions[0].function.arguments);
            waiting = worker.repo.askUser(run.id, redact(redactSensitiveText(question)));
            break;
          }
          if (turn === lastTurn) throw new Error('PANABOT_TOOL_LIMIT');
          messages.push({ content: response.text, role: 'assistant', tool_calls: response.calls });
          let desktopImage: string | undefined;
          for (const call of response.calls) {
            check();
            let output: string;
            if (call.function.name === saveAccountMemoryTool.function.name) {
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
                    lastTurn = 11;
                    output = JSON.stringify({
                      status: 'granted',
                      message:
                        'The user allowed desktop control for this session. The desktop tools are now available.',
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
            } else if (call.function.name.startsWith('desktop_')) {
              if (
                !computer ||
                computer !== desktopAtDispatch ||
                this.getComputer(worker.scope, run) !== computer ||
                (run.routine && !worker.repo.routineAllowsComputer(run))
              )
                throw new Error('PANABOT_COMPUTER_STOPPED');
              const action = await computer.call(
                call.function.name,
                call.function.arguments,
                signal,
              );
              check();
              output = sanitize(action.text);
              desktopImage = action.image ?? desktopImage;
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
            } else {
              output = await executeFileTool(
                worker.files,
                run.attachmentIds,
                call.function.name,
                call.function.arguments,
              );
            }
            check();
            worker.repo.appendRunEvent(run.id, 'tool.' + call.function.name);
            messages.push({ content: output, role: 'tool', tool_call_id: call.id });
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
        if (waiting) continue;
        if (text === undefined) throw new Error('PANABOT_TOOL_LIMIT');
        if (!worker.live || signal.aborted) throw new Error('PANABOT_WORKSPACE_CLOSED');
        await this.model.authorize(worker.scope, true, signal);
        if (!worker.live || worker.repo.getRun(run.id)?.status !== 'running') continue;
        const clean = this.vaultRedactor(worker.directory)(redactSensitiveText(text));
        const files: PanabotArtifact[] = [];
        let committed = false;
        try {
          if (!requestedFiles.size) files.push(await worker.files.report(run.id, clean));
          for (const file of requestedFiles.values()) {
            check();
            files.push(await worker.files.report(run.id, file.content, file.name));
          }
          if (worker.live && !signal.aborted)
            committed = worker.repo.completeRun(run.id, clean, files);
        } finally {
          if (!committed) await Promise.all(files.map((file) => worker.files.discardReport(file)));
        }
        if (committed && proposed && mayExtract() && worker.live && !signal.aborted) {
          const saved = await this.model
            .saveAccountMemory(payer, proposed.text, proposed.kind, signal)
            .catch(() => false);
          if (saved && worker.live && !signal.aborted) worker.repo.recordAccountMemorySaved(run.id);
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
              : error instanceof Error && /^PANABOT_[A-Z_]+$/.test(error.message)
                ? error.message
                : 'PANABOT_RUN_INTERRUPTED';
          worker.repo.transitionRun(run.id, status, { reason });
        }
      } finally {
        if (run.routine && computer) this.scheduledComputer?.stop(computer);
        worker.active = undefined;
      }
    }
  }

  private async messages(worker: Worker, run: PanabotRun): Promise<ModelMessage[]> {
    const files: string[] = [];
    for (const id of run.attachmentIds) {
      if (!worker.live) throw new Error('PANABOT_WORKSPACE_CLOSED');
      const file = worker.repo.getAttachment(id);
      if (!file) throw new Error('PANABOT_FILE_MISSING');
      files.push(await worker.files.excerpt(file));
    }
    const messages: ModelMessage[] = [
      {
        content: redactSensitiveText(
          [
            run.instructions || 'Help the user with the task in their language.',
            'Use the desktop tools or request_desktop_access for requests to connect to or operate the user’s local computer. Use desktop_list_downloads to list Downloads and desktop_create_text_document to create a .txt file in Documents when requested.',
            'In direct chat, for “my repositories” use the GitHub account connected to PanaChat. Pass connectionScope "personal" both when finding and calling the tool that lists repositories for the authenticated user, including when the active wallet belongs to an organization.',
          ].join('\n\n'),
        ),
        role: 'system',
      },
      { content: redactSensitiveText(run.prompt), role: 'user' },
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
