import { existsSync } from 'node:fs';
import nodePath from 'node:path';

import { app, dialog, globalShortcut, powerMonitor, safeStorage, shell } from 'electron';

import type {
  ComputerSession,
  DesktopComputerSession,
  DesktopControlDiagnostics,
} from '@/modules/panabot/device/computer';
import type { SessionPermissionLevel } from '@/modules/panabot/device/permissions';
import type { RemoteComputerSession } from '@/modules/panabot/device/remote';
import { PanabotShellManager } from '@/modules/panabot/device/shell';
import type { BrowserReader, PanabotRuntime, Workspace } from '@/modules/panabot/runtime';
import { getIpcContext } from '@/utils/ipc/base';
import { netFetch } from '@/utils/net-fetch';
import type {
  PanabotBootstrap,
  PanabotBridge,
  PanabotRun,
  PanabotScope,
} from '~common/panabot/contracts';

import { ControllerModule, IpcMethod } from './index';
import RemoteServerConfigCtr from './RemoteServerConfigCtr';

function safeFailure(error: unknown): never {
  throw new Error(
    error instanceof Error && /^PANABOT_[A-Z_]+$/.test(error.message)
      ? error.message
      : 'PANABOT_LOCAL_ERROR',
  );
}

export default class PanabotCtr extends ControllerModule implements PanabotBridge {
  static override readonly groupName = 'panabot';
  private computer?: DesktopComputerSession | RemoteComputerSession;
  private computerPermissionLevel: SessionPermissionLevel = 'none';
  private remoteHost?: { code: string; signal: AbortSignal; stop: () => void };
  private readonly shellManager = new PanabotShellManager();
  private computerChatRunId?: string;
  private computerPrompt?: { scope: PanabotScope };
  private computerRoutine?: { id: string; runId: string };
  private routineComputerPrompt?: { id: string; scope: PanabotScope };
  private readonly stopShortcut = 'Control+Alt+Shift+F12';

  private endControl() {
    this.computerPrompt = undefined;
    this.computerChatRunId = undefined;
    this.computerRoutine = undefined;
    this.computerPermissionLevel = 'none';
    void this.shellManager.killAll();
    const current = this.computer;
    this.computer = undefined;
    if (current) {
      current.stop();
      globalShortcut.unregister(this.stopShortcut);
    }
  }

  private async openComputer(
    session: DesktopComputerSession | RemoteComputerSession,
    routine?: typeof this.computerRoutine,
  ) {
    if (!globalShortcut.register(this.stopShortcut, () => this.endControl()))
      throw new Error('PANABOT_COMPUTER_SHORTCUT');
    this.computer = session;
    this.computerRoutine = routine;
    this.computerPermissionLevel = routine ? 'full_control' : 'read_and_workspace';
    session.signal.addEventListener(
      'abort',
      () => {
        if (this.computer === session) this.endControl();
      },
      { once: true },
    );
    try {
      await session.start();
      session.signal.throwIfAborted();
      return session;
    } catch (error) {
      if (this.computer === session) this.endControl();
      throw error;
    }
  }

  private async openScheduledComputer(scope: PanabotScope, run: PanabotRun, signal: AbortSignal) {
    const { DesktopComputerSession, supportsDesktopControl } =
      await import('@/modules/panabot/device/computer');
    signal.throwIfAborted();
    if (!run.routine || !supportsDesktopControl() || this.stopped || this.sleeping || this.locked)
      throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    if (this.computer || this.computerPrompt || this.routineComputerPrompt)
      throw new Error('PANABOT_COMPUTER_BUSY');
    const session = new DesktopComputerSession(scope, run.botId);
    const cancel = () => {
      if (this.computer === session) this.endControl();
    };
    signal.addEventListener('abort', cancel, { once: true });
    session.signal.addEventListener('abort', () => signal.removeEventListener('abort', cancel), {
      once: true,
    });
    return this.openComputer(session, { id: run.routine.id, runId: run.id });
  }

  private sameScope(first: PanabotScope | undefined, second: PanabotScope) {
    return (
      first && first.ownerKey === second.ownerKey && first.organizationId === second.organizationId
    );
  }

  @IpcMethod()
  async computerStatus({ scope }: Parameters<PanabotBridge['computerStatus']>[0]) {
    this.assertCaller();
    const { supportsDesktopControl } = await import('@/modules/panabot/device/computer');
    const current = this.computer;
    const active = Boolean(
      current?.tools.length && !current.signal.aborted && this.sameScope(current.scope, scope),
    );
    return {
      botId: active ? current!.botId : null,
      permissionLevel: active ? this.computerPermissionLevel : ('none' as SessionPermissionLevel),
      remote: active && 'remote' in current! ? true : false,
      supported: supportsDesktopControl(),
    };
  }

  @IpcMethod()
  async setComputerPermissionLevel({
    level,
    scope,
  }: {
    level: SessionPermissionLevel;
    scope: PanabotScope;
  }) {
    this.assertCaller();
    if (!['none', 'read_and_workspace', 'full_control'].includes(level)) {
      throw new Error('PANABOT_INVALID_INPUT');
    }
    if (level === 'none') {
      await this.stopComputer({ scope });
      return 'none' as SessionPermissionLevel;
    }
    if (!this.computer || !this.sameScope(this.computer.scope, scope)) {
      throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    }
    this.computerPermissionLevel = level;
    return this.computerPermissionLevel;
  }

  @IpcMethod()
  async diagnoseComputer(): Promise<DesktopControlDiagnostics> {
    this.assertCaller();
    const { diagnoseDesktopControl } = await import('@/modules/panabot/device/computer');
    return diagnoseDesktopControl(process.resourcesPath);
  }

  @IpcMethod()
  async hostRemoteComputer({
    address,
    scope,
  }: {
    address?: string;
    scope: PanabotScope;
  }): Promise<{ addresses: string[]; code: string }> {
    this.assertCaller();
    const { readScope } = await import('@/modules/panabot/validation');
    const verified = readScope(scope);
    const { hostAddresses, hostRemote } = await import('@/modules/panabot/device/remote');
    const { DesktopComputerSession } = await import('@/modules/panabot/device/computer');
    const addresses = hostAddresses();
    const target = address || addresses[0] || '127.0.0.1';
    this.remoteHost?.stop();
    const hosted = await hostRemote(target, async (peer, signal) => {
      const t = this.app.i18n.ns('dialog');
      const window = this.app.browserManager.getMainWindow().browserWindow;
      const answer = await dialog.showMessageBox(window, {
        buttons: [t('confirm.cancel'), t('computer.allow')],
        cancelId: 0,
        defaultId: 0,
        detail: `${t('computer.explain')}\n\nPeer: ${peer}`,
        message: t('computer.title'),
        signal,
        title: t('computer.title'),
        type: 'warning',
      });
      if (answer.response !== 1 || signal.aborted) return undefined;
      const session = new DesktopComputerSession(verified, 'remote-host');
      await session.start();
      return session as ComputerSession & { stop: () => void };
    });
    this.remoteHost = hosted;
    hosted.signal.addEventListener(
      'abort',
      () => {
        if (this.remoteHost === hosted) this.remoteHost = undefined;
      },
      { once: true },
    );
    return { addresses, code: hosted.code };
  }

  @IpcMethod()
  async stopRemoteComputer() {
    this.assertCaller();
    this.remoteHost?.stop();
    this.remoteHost = undefined;
  }

  @IpcMethod()
  async connectRemoteComputer({
    botId,
    code,
    scope,
  }: {
    botId: string;
    code: string;
    scope: PanabotScope;
  }): Promise<boolean> {
    this.assertCaller();
    try {
      const { readId, readScope } = await import('@/modules/panabot/validation');
      const verified = readScope(scope);
      const validBotId = readId(botId);
      const { RemoteComputerSession } = await import('@/modules/panabot/device/remote');
      if (this.computer || this.computerPrompt || this.routineComputerPrompt) {
        throw new Error('PANABOT_COMPUTER_BUSY');
      }
      const session = new RemoteComputerSession(verified, validBotId, code);
      await this.openComputer(session);
      return true;
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async stopComputer({ scope, sessionOnly }: Parameters<PanabotBridge['stopComputer']>[0]) {
    this.assertCaller();
    if (sessionOnly === true && this.computerRoutine) return;
    if (
      this.sameScope(this.computer?.scope, scope) ||
      this.sameScope(this.computerPrompt?.scope, scope)
    )
      this.endControl();
  }

  @IpcMethod()
  async startComputer({ scope, botId }: Parameters<PanabotBridge['startComputer']>[0]) {
    this.assertCaller();
    try {
      const { readScope } = await import('@/modules/panabot/validation');
      return !!(await this.requestSessionComputer(readScope(scope), botId));
    } catch (error) {
      return safeFailure(error);
    }
  }

  private async requestSessionComputer(
    scope: PanabotScope,
    botId: string,
    turn?: { id: string; signal: AbortSignal },
  ) {
    const { DesktopComputerSession, supportsDesktopControl } =
      await import('@/modules/panabot/device/computer');
    turn?.signal.throwIfAborted();
    if (!supportsDesktopControl() || this.stopped || this.locked || this.sleeping)
      throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    if (this.computerPrompt || this.computer || this.routineComputerPrompt)
      throw new Error('PANABOT_COMPUTER_BUSY');
    const ticket = { scope };
    this.computerPrompt = ticket;
    let started: DesktopComputerSession | undefined;
    try {
      const runtime = await this.load();
      return await runtime.withWorkspace(scope, async ({ repo }, check) => {
        const bot = repo.getBot(botId);
        if (!bot || bot.archived) throw new Error('PANABOT_NOT_FOUND');
        turn?.signal.throwIfAborted();
        if (this.computerPrompt !== ticket) return;
        const t = this.app.i18n.ns('dialog');
        const window = this.app.browserManager.getMainWindow().browserWindow;
        const answer = await dialog.showMessageBox(window, {
          type: 'warning',
          title: t('computer.title'),
          message: t('computer.title') + ' — ' + bot.name,
          detail: t('computer.explain'),
          buttons: [t('confirm.cancel'), t('computer.allow')],
          cancelId: 0,
          defaultId: 0,
          signal: turn?.signal,
        });
        check();
        turn?.signal.throwIfAborted();
        if (answer.response !== 1 || this.computerPrompt !== ticket) return;
        started = new DesktopComputerSession(scope, botId);
        const cancel = () => {
          if (this.computer === started) this.endControl();
        };
        turn?.signal.addEventListener('abort', cancel, { once: true });
        try {
          await this.openComputer(started);
          check();
          turn?.signal.throwIfAborted();
          this.computerChatRunId = turn?.id;
          return started;
        } finally {
          turn?.signal.removeEventListener('abort', cancel);
        }
      });
    } catch (error) {
      if (started && this.computer === started) this.endControl();
      throw error;
    } finally {
      if (this.computerPrompt === ticket) this.computerPrompt = undefined;
    }
  }

  @IpcMethod()
  async setRoutineComputer(input: Parameters<PanabotBridge['setRoutineComputer']>[0]) {
    this.assertCaller();
    const { readId } = await import('@/modules/panabot/validation');
    const id = readId(input?.routineId);
    return this.withWorkspace(input?.scope, async ({ repo, scope }, check) => {
      const routine = repo.getRoutine(id);
      if (!routine || routine.revision !== input.revision)
        throw new Error('PANABOT_REVISION_CONFLICT');
      if (input.enabled !== true) {
        if (
          this.routineComputerPrompt?.id === id &&
          this.sameScope(this.routineComputerPrompt.scope, scope)
        )
          this.routineComputerPrompt = undefined;
        repo.setRoutineComputer(id, input.revision);
        if (this.sameScope(this.computer?.scope, scope) && this.computerRoutine?.id === id)
          this.endControl();
        return true;
      }
      const { supportsDesktopControl } = await import('@/modules/panabot/device/computer');
      const bot = repo.getBot(routine.botId);
      if (!supportsDesktopControl() || !routine.enabled || !bot || bot.archived)
        throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
      if (this.computer || this.computerPrompt || this.routineComputerPrompt)
        throw new Error('PANABOT_COMPUTER_BUSY');
      const ticket = { id, scope };
      this.routineComputerPrompt = ticket;
      const t = this.app.i18n.ns('dialog');
      const window = this.app.browserManager.getMainWindow().browserWindow;
      try {
        const answer = await dialog.showMessageBox(window, {
          buttons: [t('confirm.cancel'), t('computer.scheduleAllow')],
          cancelId: 0,
          defaultId: 0,
          detail: t('computer.scheduleExplain', { bot: bot.name, routine: routine.name }),
          message: t('computer.scheduleTitle'),
          title: t('computer.scheduleTitle'),
          type: 'warning',
        });
        check();
        if (answer.response !== 1 || this.routineComputerPrompt !== ticket) return false;
        repo.setRoutineComputer(id, input.revision, bot.revision);
        return true;
      } finally {
        if (this.routineComputerPrompt === ticket) this.routineComputerPrompt = undefined;
      }
    });
  }
  private loading?: Promise<PanabotRuntime>;
  private runtime?: PanabotRuntime;
  private browserReader?: BrowserReader;
  private stopped = false;
  private locked = false;
  private sleeping = false;
  private observers = new Set<(scope: PanabotScope) => void>();

  assertCaller() {
    const ctx = getIpcContext();
    const frame = ctx?.event.senderFrame;
    if (
      !ctx ||
      !frame ||
      ctx.sender !== this.app.browserManager.getMainWindow().webContents ||
      frame !== ctx.sender.mainFrame ||
      !frame.url.startsWith('app://renderer/')
    )
      throw new Error('PANABOT_UNTRUSTED_CALLER');
  }

  private load() {
    this.loading ??= Promise.all([
      import('@/modules/panabot/installation'),
      import('@/modules/panabot/runtime'),
      import('@/modules/panabot/managedModel'),
      import('@/modules/panabot/integrations/vault'),
    ])
      .then(
        ([
          { PanabotInstallation },
          { PanabotRuntime },
          { PanabotManagedModel },
          { createVaultRedactor },
        ]) => {
          if (this.stopped) throw new Error('PANABOT_QUIT');
          const account = this.app.getController(RemoteServerConfigCtr);
          const runtime = new PanabotRuntime(
            new PanabotInstallation(app.getPath('userData')),
            new PanabotManagedModel(account, netFetch),
            this.app.appStoragePath,
            (directory) => createVaultRedactor(directory, safeStorage),
            () => this.browserReader,
            (scope, run) =>
              this.computer?.tools.length &&
              this.computer.matches(scope, run.botId) &&
              (this.computerRoutine
                ? this.computerRoutine.runId === run.id
                : run.origin === 'chat' &&
                  (this.computerChatRunId === run.id || run.createdAt >= this.computer.enabledAt))
                ? this.computer
                : undefined,
            async ({ args, botName, connector, tool }, signal) => {
              signal.throwIfAborted();
              const t = this.app.i18n.ns('dialog');
              const window = this.app.browserManager.getMainWindow().browserWindow;
              const result = await dialog.showMessageBox(window, {
                buttons: [t('confirm.cancel'), t('connector.allowOnce')],
                cancelId: 0,
                defaultId: 0,
                detail: `${t('connector.details', { botName, connector, tool })}\n\n${args}`,
                message: t('connector.title'),
                signal,
                title: t('connector.title'),
                type: 'question',
              });
              return !signal.aborted && result.response === 1;
            },
            {
              open: (scope, run, signal) => this.openScheduledComputer(scope, run, signal),
              stop: (session) => {
                if (this.computer === session) this.endControl();
              },
            },
            (scope, run, signal) =>
              this.requestSessionComputer(scope, run.botId, { id: run.id, signal }),
            {
              approveAction: async (request, signal) => {
                signal.throwIfAborted();
                const t = this.app.i18n.ns('dialog');
                const window = this.app.browserManager.getMainWindow().browserWindow;
                const result = await dialog.showMessageBox(window, {
                  buttons: [t('confirm.cancel'), t('computer.allow')],
                  cancelId: 0,
                  defaultId: 0,
                  detail: `${request.summary}\n\n${request.detail}`,
                  message: `${t('computer.title')} (${request.tool})`,
                  signal,
                  title: t('computer.title'),
                  type: 'warning',
                });
                return !signal.aborted && result.response === 1;
              },
              getLevel: (scope, run) => {
                if (
                  this.computer &&
                  this.computer.matches(scope, run.botId) &&
                  !this.computer.signal.aborted
                ) {
                  return this.computerPermissionLevel;
                }
                return 'none';
              },
              shellManager: this.shellManager,
            },
          );
          this.runtime = runtime;
          runtime.onWorkspaceInterrupted((scope) => {
            if (this.sameScope(this.routineComputerPrompt?.scope, scope))
              this.routineComputerPrompt = undefined;
            if (
              this.sameScope(this.computer?.scope, scope) ||
              this.sameScope(this.computerPrompt?.scope, scope)
            )
              this.endControl();
            for (const listener of this.observers) {
              try {
                listener(scope);
              } catch {
                /* Close the other device resources even if this one was already destroyed. */
              }
            }
          });
          if (this.locked || this.sleeping) runtime.suspend();
          runtime.start();
          return runtime;
        },
      )
      .catch((error) => {
        this.loading = undefined;
        throw error;
      });
    return this.loading;
  }

  onWorkspaceInterrupted(listener: (scope: PanabotScope) => void) {
    this.observers.add(listener);
    return () => this.observers.delete(listener);
  }

  registerBrowserReader(reader: BrowserReader) {
    this.browserReader = reader;
    return () => {
      if (this.browserReader === reader) this.browserReader = undefined;
    };
  }

  afterAppReady() {
    const unsubscribe = this.app.getController(RemoteServerConfigCtr).onSessionChange(() => {
      this.runtime?.interrupt('PANABOT_ACCOUNT_CHANGED');
      void this.runtime?.tick().catch(() => {});
    });
    powerMonitor.on('lock-screen', () => {
      this.locked = true;
      this.runtime?.suspend();
    });
    powerMonitor.on('suspend', () => {
      this.sleeping = true;
      this.runtime?.suspend();
    });
    powerMonitor.on('unlock-screen', () => {
      this.locked = false;
      if (!this.sleeping) this.runtime?.resume();
    });
    powerMonitor.on('resume', () => {
      this.sleeping = false;
      if (!this.locked) this.runtime?.resume();
    });
    app.once('before-quit', () => {
      this.stopped = true;
      this.endControl();
      unsubscribe();
      this.runtime?.close();
      this.observers.clear();
    });
  }

  afterFirstFrame() {
    if (existsSync(nodePath.join(app.getPath('userData'), 'panabot', 'installation.json')))
      void this.load().catch(() => {});
  }

  async withWorkspace<T>(
    scope: PanabotScope,
    work: (workspace: Workspace, check: () => void) => T | Promise<T>,
  ): Promise<T> {
    this.assertCaller();
    try {
      const { readScope } = await import('@/modules/panabot/validation');
      return await (await this.load()).withWorkspace(readScope(scope), work);
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async bootstrap(): Promise<PanabotBootstrap> {
    this.assertCaller();
    const runtime = await this.load();
    const session = await runtime.model.identity();
    const base = {
      consent: runtime.installation.consent,
      version: 1 as const,
    };
    if (!session) return { ...base, ownerKey: null, scopes: [] };
    const scopes: PanabotBootstrap['scopes'] = [{ label: '', organizationId: null }];
    let membershipUnavailable = false;
    if (base.consent) {
      const organizations = await runtime.model.organizations(session.ownerKey).catch(() => {
        membershipUnavailable = true;
        return [];
      });
      scopes.push(...organizations);
    }
    if ((await runtime.model.identity())?.ownerKey !== session.ownerKey)
      return { ...base, ownerKey: null, scopes: [] };
    return { ...base, membershipUnavailable, ownerKey: session.ownerKey, scopes };
  }

  @IpcMethod()
  async setConsent(input: { enabled: boolean }) {
    this.assertCaller();
    const { readConsent } = await import('@/modules/panabot/validation');
    const enabled = readConsent(input?.enabled);
    const runtime = await this.load();
    if (enabled && !(await runtime.model.identity())) throw new Error('PANABOT_SIGN_IN');
    try {
      return runtime.setConsent(enabled);
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async configureAccountMemory(input: Parameters<PanabotBridge['configureAccountMemory']>[0]) {
    this.assertCaller();
    try {
      const { readScope, readConsent } = await import('@/modules/panabot/validation');
      const { ownerKey } = readScope({ organizationId: null, ownerKey: input?.ownerKey });
      await (
        await this.load()
      ).configureAccountMemory(
        ownerKey,
        readConsent(input?.enabled),
        input?.autoExtract === undefined ? false : readConsent(input.autoExtract),
      );
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async remember(input: Parameters<PanabotBridge['remember']>[0]) {
    this.assertCaller();
    try {
      const { readScope } = await import('@/modules/panabot/validation');
      return await (await this.load()).remember(readScope(input?.scope), input?.text);
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async snapshot(input: Parameters<PanabotBridge['snapshot']>[0]) {
    return this.withWorkspace(input?.scope, ({ repo }) => repo.snapshot());
  }

  @IpcMethod()
  async progress(input: Parameters<PanabotBridge['progress']>[0]) {
    return this.withWorkspace(input?.scope, async ({ scope }) =>
      (await this.load()).liveProgress(scope),
    );
  }

  @IpcMethod()
  async events(input: Parameters<PanabotBridge['events']>[0]) {
    return this.withWorkspace(input?.scope, async ({ repo }, check) => {
      const { readSequence } = await import('@/modules/panabot/validation');
      check();
      return repo.events(readSequence(input.afterSequence));
    });
  }

  @IpcMethod()
  async history(input: Parameters<PanabotBridge['history']>[0]) {
    return this.withWorkspace(input?.scope, async ({ repo }, check) => {
      const { readId } = await import('@/modules/panabot/validation');
      check();
      return repo.history(
        readId(input.botId),
        input.before === undefined ? undefined : readId(input.before),
        input.threadId == null ? input.threadId : readId(input.threadId),
      );
    });
  }

  @IpcMethod()
  async usage(input: Parameters<PanabotBridge['usage']>[0]) {
    this.assertCaller();
    try {
      const { readUsageRange } = await import('@/modules/panabot/usage');
      const { readScope } = await import('@/modules/panabot/validation');
      return await (await this.load()).usage(readScope(input?.scope), readUsageRange(input?.range));
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async models(input: Parameters<PanabotBridge['models']>[0]) {
    return this.withWorkspace(input?.scope, async ({ scope }) => {
      const model = (await this.load()).model;
      if (input.walletOrganizationId === undefined) return model.models(scope);
      const { readWalletOrganizationId } = await import('@/modules/panabot/validation');
      const { billingScope } = await import('@/modules/panabot/managedModel');
      const payer = billingScope(scope, readWalletOrganizationId(input.walletOrganizationId));
      await model.authorize(payer);
      return model.models(payer);
    });
  }

  @IpcMethod()
  async walletBalances(input: Parameters<PanabotBridge['walletBalances']>[0]) {
    return this.withWorkspace(input?.scope, async ({ scope }) =>
      (await this.load()).model.walletBalances(scope, input.syncLive === true),
    );
  }

  @IpcMethod()
  async send(input: Parameters<PanabotBridge['send']>[0]) {
    this.assertCaller();
    try {
      const { readScope, readCommand } = await import('@/modules/panabot/validation');
      const scope = readScope(input?.scope);
      const state = await (await this.load()).send(scope, readCommand(input?.command));
      const active = this.computerRoutine;
      if (
        active &&
        this.sameScope(this.computer?.scope, scope) &&
        !state.routines.some((routine) => routine.id === active.id && routine.computerGrant)
      )
        this.endControl();
      return state;
    } catch (error) {
      return safeFailure(error);
    }
  }

  @IpcMethod()
  async attachFile(input: Parameters<PanabotBridge['attachFile']>[0]) {
    return this.withWorkspace(input?.scope, async ({ files, repo }, check) => {
      const { textExtensions } = await import('@/modules/panabot/files');
      check();
      const selection = await dialog.showOpenDialog(
        this.app.browserManager.getMainWindow().browserWindow,
        {
          filters: [{ extensions: textExtensions, name: 'Text' }],
          properties: ['openFile'],
        },
      );
      if (selection.canceled || !selection.filePaths[0]) return null;
      check();
      const file = await files.importSelected(selection.filePaths[0]);
      try {
        check();
        repo.addAttachment(file);
        return file;
      } catch (error) {
        await files.discard(file.id, 'attachment');
        throw error;
      }
    });
  }

  @IpcMethod()
  async previewFile(input: Parameters<PanabotBridge['previewFile']>[0]) {
    return this.withWorkspace(input?.scope, async ({ repo, files }, check) => {
      const { readId } = await import('@/modules/panabot/validation');
      const id = readId(input.id);
      check();
      const artifact = input.kind === 'report' ? repo.getArtifact(id) : null;
      let content: string;
      if (input.kind === 'attachment' && repo.getAttachment(id)) {
        content = await files.content(id);
      } else if (artifact) {
        content = (await files.reportBytes(artifact)).toString('utf8');
      } else {
        throw new Error('PANABOT_NOT_FOUND');
      }
      check();
      return { text: content.slice(0, 16_000), truncated: content.length > 16_000 };
    });
  }

  @IpcMethod()
  async openArtifact(input: Parameters<PanabotBridge['openArtifact']>[0]) {
    return this.withWorkspace(input?.scope, async ({ repo, files }, check) => {
      const { readId } = await import('@/modules/panabot/validation');
      check();
      const artifact = repo.getArtifact(readId(input.id));
      if (!artifact) throw new Error('PANABOT_NOT_FOUND');
      const data = await files.reportBytes(artifact);
      check();
      if (data.byteLength !== artifact.size) throw new Error('PANABOT_FILE_CHANGED');
      if (await shell.openPath(files.reportPath(artifact))) throw new Error('PANABOT_FILE_MISSING');
    });
  }
}
