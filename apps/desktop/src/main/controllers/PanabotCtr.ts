import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import nodePath from 'node:path';

import {
  app,
  dialog,
  type Event as ElectronEvent,
  globalShortcut,
  type Input,
  powerMonitor,
  safeStorage,
  shell,
  type WebContents,
  webContents,
} from 'electron';

import type {
  ComputerSession,
  DesktopComputerSession,
  DesktopControlDiagnostics,
} from '@/modules/panabot/device/computer';
import type { SessionPermissionLevel } from '@/modules/panabot/device/permissions';
import type { RemoteComputerSession } from '@/modules/panabot/device/remote';
import { PanabotShellManager } from '@/modules/panabot/device/shell';
import { PanabotLocalApi } from '@/modules/panabot/localApi';
import {
  collectParityState,
  type ParityControllerDeps,
  runParityAction,
} from '@/modules/panabot/parityBridge';
import type { BrowserReader, PanabotRuntime, Workspace } from '@/modules/panabot/runtime';
import { getIpcContext } from '@/utils/ipc/base';
import { netFetch } from '@/utils/net-fetch';
import type {
  PanabotBootstrap,
  PanabotBridge,
  PanabotParityAction,
  PanabotParityState,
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

export function isStopShortcutInput(
  input: Pick<
    Input,
    'alt' | 'code' | 'control' | 'isAutoRepeat' | 'key' | 'meta' | 'shift' | 'type'
  >,
): boolean {
  return (
    input.type === 'keyDown' &&
    !input.isAutoRepeat &&
    (input.key === 'Escape' || input.code === 'Escape') &&
    input.shift &&
    !input.control &&
    !input.alt &&
    !input.meta
  );
}

export default class PanabotCtr extends ControllerModule implements PanabotBridge {
  static override readonly groupName = 'panabot';
  private computer?: DesktopComputerSession | RemoteComputerSession;
  private computerPermissionLevel: SessionPermissionLevel = 'none';
  private readonly sessionPermissions = new Map<string, SessionPermissionLevel>();
  private remoteHost?: {
    addresses: string[];
    code: string;
    scopeKey: string;
    signal: AbortSignal;
    stop: () => void;
  };
  private remoteHostStarting = false;
  private localApi?: { scopeKey: string; server: PanabotLocalApi; token: string; url: string };
  private liveVoiceState: PanabotParityState['liveVoiceState'] = 'idle';
  private readonly shellManagers = new Map<string, PanabotShellManager>();
  private computerChatRunId?: string;
  private computerPrompt?: { scope: PanabotScope };
  private computerRoutine?: { id: string; runId: string };
  private routineComputerPrompt?: { id: string; scope: PanabotScope };
  private readonly stopShortcut = 'Shift+Escape';
  private stopShortcutCleanup?: () => void;

  private registerStopShortcut(onStop: () => void, requireGlobal = true): () => void {
    const trigger = () => setImmediate(onStop);
    const registeredGlobal = globalShortcut.register(this.stopShortcut, trigger);
    if (requireGlobal && !registeredGlobal) {
      throw new Error('PANABOT_COMPUTER_SHORTCUT');
    }

    const attached = new Set<WebContents>();
    const onBeforeInput = (event: ElectronEvent, input: Input) => {
      if (!isStopShortcutInput(input)) return;
      event.preventDefault();
      trigger();
    };
    const attach = (contents: WebContents) => {
      if (!contents || contents.isDestroyed?.() || attached.has(contents)) return;
      attached.add(contents);
      contents.on('before-input-event', onBeforeInput);
      contents.once?.('destroyed', () => attached.delete(contents));
    };
    const onWebContentsCreated = (_event: ElectronEvent, contents: WebContents) => {
      attach(contents);
    };

    for (const contents of webContents?.getAllWebContents?.() ?? []) {
      attach(contents);
    }
    app.on?.('web-contents-created', onWebContentsCreated);

    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      app.off?.('web-contents-created', onWebContentsCreated);
      for (const contents of attached) {
        if (!contents.isDestroyed?.()) {
          contents.off?.('before-input-event', onBeforeInput);
        }
      }
      attached.clear();
      if (registeredGlobal) {
        globalShortcut.unregister(this.stopShortcut);
      }
    };
  }

  private clearStopShortcut() {
    const cleanup = this.stopShortcutCleanup;
    this.stopShortcutCleanup = undefined;
    cleanup?.();
  }

  private scopeKey(scope: PanabotScope) {
    return `${scope.ownerKey}:${scope.organizationId ?? ''}`;
  }

  private shellManagerFor(scope: PanabotScope): PanabotShellManager {
    const key = this.scopeKey(scope);
    let manager = this.shellManagers.get(key);
    if (!manager) {
      manager = new PanabotShellManager();
      this.shellManagers.set(key, manager);
    }
    return manager;
  }

  private async killShells(scope?: PanabotScope): Promise<void> {
    if (scope) {
      const key = this.scopeKey(scope);
      const manager = this.shellManagers.get(key);
      this.shellManagers.delete(key);
      if (manager) await manager.killAll();
      return;
    }
    const managers = [...this.shellManagers.values()];
    this.shellManagers.clear();
    await Promise.all(managers.map((m) => m.killAll()));
  }

  private effectivePermissionLevel(scope: PanabotScope): SessionPermissionLevel {
    const stored = this.sessionPermissions.get(this.scopeKey(scope));
    if (stored && stored !== 'none') return stored;
    if (
      this.computer &&
      this.sameScope(this.computer.scope, scope) &&
      !this.computer.signal.aborted
    ) {
      return this.computerPermissionLevel;
    }
    return 'none';
  }

  private endControl(scope?: PanabotScope) {
    if (scope) {
      const key = this.scopeKey(scope);
      this.sessionPermissions.delete(key);
      if (this.sameScope(this.computerPrompt?.scope, scope)) this.computerPrompt = undefined;
      if (this.sameScope(this.computer?.scope, scope)) {
        this.computerChatRunId = undefined;
        this.computerRoutine = undefined;
        this.computerPermissionLevel = 'none';
        const current = this.computer;
        this.computer = undefined;
        current.stop();
        this.clearStopShortcut();
      }
      if (this.remoteHost?.scopeKey === key) {
        this.remoteHost.stop();
        this.remoteHost = undefined;
      }
      void this.killShells(scope);
      return;
    }
    this.computerPrompt = undefined;
    this.computerChatRunId = undefined;
    this.computerRoutine = undefined;
    this.computerPermissionLevel = 'none';
    this.sessionPermissions.clear();
    void this.killShells();
    const current = this.computer;
    this.computer = undefined;
    if (current) {
      current.stop();
      this.clearStopShortcut();
    }
    if (this.remoteHost) {
      this.remoteHost.stop();
      this.remoteHost = undefined;
    }
  }

  private async openComputer(
    session: DesktopComputerSession | RemoteComputerSession,
    routine?: typeof this.computerRoutine,
    permissionLevel?: SessionPermissionLevel,
  ) {
    this.clearStopShortcut();
    this.stopShortcutCleanup = this.registerStopShortcut(() => this.endControl(), true);
    this.computer = session;
    this.computerRoutine = routine;
    this.computerPermissionLevel = permissionLevel ?? 'full_control';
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
      permissionLevel: this.effectivePermissionLevel(scope),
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
    return this.withWorkspace(scope, async ({ scope: verified }, check) => {
      const key = this.scopeKey(verified);
      if (level === 'none') {
        this.sessionPermissions.delete(key);
        await this.stopComputer({ scope: verified });
        return 'none' as SessionPermissionLevel;
      }
      if (level === 'full_control' && this.effectivePermissionLevel(verified) !== 'full_control') {
        const t = this.app.i18n.ns('dialog');
        const window = this.app.browserManager.getMainWindow().browserWindow;
        const answer = await dialog.showMessageBox(window, {
          buttons: [t('confirm.cancel'), t('computer.allow')],
          cancelId: 0,
          defaultId: 0,
          detail: `${t('computer.explain')}\n\nFull Control grants unattended shell execution, filesystem writes/deletes, and desktop control for this workspace.`,
          message: `${t('computer.title')} — Full Control`,
          title: t('computer.title'),
          type: 'warning',
        });
        check();
        if (answer.response !== 1) return this.effectivePermissionLevel(verified);
      }
      this.sessionPermissions.set(key, level);
      if (this.computer && this.sameScope(this.computer.scope, verified)) {
        this.computerPermissionLevel = level;
      }
      return level;
    });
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
    return this.withWorkspace(scope, async ({ scope: verified }, check) => {
      if (
        this.stopped ||
        this.locked ||
        this.sleeping ||
        this.computer ||
        this.remoteHostStarting
      ) {
        throw new Error('PANABOT_COMPUTER_BUSY');
      }
      this.remoteHostStarting = true;
      try {
        const { hostAddresses, hostRemote } = await import('@/modules/panabot/device/remote');
        const { DesktopComputerSession } = await import('@/modules/panabot/device/computer');
        const addresses = hostAddresses();
        const target = address || addresses[0] || '127.0.0.1';
        this.remoteHost?.stop();
        const key = this.scopeKey(verified);
        const hosted = await hostRemote(target, async (peer, signal) => {
          if (this.stopped || this.locked || this.sleeping || this.computer) return undefined;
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
          if (
            answer.response !== 1 ||
            signal.aborted ||
            this.stopped ||
            this.locked ||
            this.sleeping
          ) {
            return undefined;
          }
          const session = new DesktopComputerSession(verified, 'remote-host');
          const unregisterShortcut = this.registerStopShortcut(() => {
            session.stop();
            this.endControl();
          }, false);
          session.signal.addEventListener(
            'abort',
            () => {
              unregisterShortcut();
            },
            { once: true },
          );
          try {
            await session.start();
            return session as ComputerSession & { stop: () => void };
          } catch (error) {
            session.stop();
            throw error;
          }
        });
        check();
        this.remoteHost = { ...hosted, addresses, scopeKey: key };
        hosted.signal.addEventListener(
          'abort',
          () => {
            if (this.remoteHost?.code === hosted.code) this.remoteHost = undefined;
          },
          { once: true },
        );
        return { addresses, code: hosted.code };
      } finally {
        this.remoteHostStarting = false;
      }
    });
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
    return this.withWorkspace(scope, async ({ scope: verified }, check) => {
      const { readId } = await import('@/modules/panabot/validation');
      const validBotId = readId(botId);
      const { RemoteComputerSession } = await import('@/modules/panabot/device/remote');
      if (this.computer || this.computerPrompt || this.routineComputerPrompt) {
        throw new Error('PANABOT_COMPUTER_BUSY');
      }
      const session = new RemoteComputerSession(verified, validBotId, code);
      await this.openComputer(session);
      check();
      return true;
    });
  }

  @IpcMethod()
  async stopComputer({ scope, sessionOnly }: Parameters<PanabotBridge['stopComputer']>[0]) {
    this.assertCaller();
    if (sessionOnly === true && this.computerRoutine) return;
    if (
      this.sameScope(this.computer?.scope, scope) ||
      this.sameScope(this.computerPrompt?.scope, scope) ||
      this.sessionPermissions.has(this.scopeKey(scope))
    )
      this.endControl(scope);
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
    if (
      this.computer &&
      !this.computer.signal.aborted &&
      !this.computerRoutine &&
      this.sameScope(this.computer.scope, scope)
    ) {
      return this.computer;
    }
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
          await this.openComputer(started, undefined, 'full_control');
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
              !this.computer.signal.aborted &&
              this.sameScope(this.computer.scope, scope) &&
              (this.computerRoutine
                ? this.computerRoutine.runId === run.id && this.computer.matches(scope, run.botId)
                : !run.routine)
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
                const stored = this.sessionPermissions.get(this.scopeKey(scope));
                if (stored && stored !== 'none') return stored;
                if (
                  this.computer &&
                  !this.computer.signal.aborted &&
                  this.sameScope(this.computer.scope, scope) &&
                  (this.computerRoutine
                    ? this.computerRoutine.runId === run.id &&
                      this.computer.matches(scope, run.botId)
                    : !run.routine)
                ) {
                  return this.computerPermissionLevel;
                }
                return 'none';
              },
              getShellManager: (scope) => this.shellManagerFor(scope),
              shellManager: new PanabotShellManager(),
            },
          );
          this.runtime = runtime;
          runtime.onWorkspaceInterrupted((scope) => {
            const key = this.scopeKey(scope);
            if (this.sameScope(this.routineComputerPrompt?.scope, scope))
              this.routineComputerPrompt = undefined;
            this.endControl(scope);
            if (this.localApi?.scopeKey === key) {
              const api = this.localApi;
              this.localApi = undefined;
              void api.server.stop();
            }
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
      this.endControl();
      const api = this.localApi;
      this.localApi = undefined;
      void api?.server.stop();
      this.runtime?.suspend();
    });
    powerMonitor.on('suspend', () => {
      this.sleeping = true;
      this.endControl();
      const api = this.localApi;
      this.localApi = undefined;
      void api?.server.stop();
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
      this.remoteHost?.stop();
      this.remoteHost = undefined;
      void this.localApi?.server.stop();
      this.localApi = undefined;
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
    this.assertCaller();
    try {
      const { readScope } = await import('@/modules/panabot/validation');
      const scope = readScope(input?.scope);
      const runtime = await this.load();
      if ((await runtime.model.identity())?.ownerKey !== scope.ownerKey) return null;
      return runtime.liveProgress(scope, input?.botId);
    } catch {
      return null;
    }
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

  private parityDeps(): ParityControllerDeps {
    return {
      confirmStdioMcp: async (command, args) => {
        const t = this.app.i18n.ns('dialog');
        const window = this.app.browserManager.getMainWindow().browserWindow;
        const answer = await dialog.showMessageBox(window, {
          buttons: [t('confirm.cancel'), t('computer.allow')],
          cancelId: 0,
          defaultId: 0,
          detail: `Command: ${command} ${args.join(' ')}`.trim(),
          message: `${t('computer.title')} — Local MCP Server`,
          title: t('computer.title'),
          type: 'warning',
        });
        return answer.response === 1;
      },
      connectRemote: (scope, botId, code) => this.connectRemoteComputer({ botId, code, scope }),
      deleteAccountMemory: async (scope, id, layer) =>
        (await this.load()).deleteAccountMemory(scope, id, layer),
      diagnoseComputer: () => this.diagnoseComputer(),
      getComputerActive: (scope) =>
        Boolean(
          this.computer?.tools.length &&
          !this.computer.signal.aborted &&
          this.sameScope(this.computer.scope, scope),
        ),
      getLiveVoiceState: () => this.liveVoiceState,
      getLocalApiState: (scope) =>
        this.localApi && this.localApi.scopeKey === this.scopeKey(scope)
          ? { running: true, token: this.localApi.token, url: this.localApi.url }
          : { running: false },
      getMainWindow: () => this.app.browserManager.getMainWindow().browserWindow,
      getPermissionLevel: (scope) => this.effectivePermissionLevel(scope),
      getRemoteHost: (scope) =>
        this.remoteHost && this.remoteHost.scopeKey === this.scopeKey(scope)
          ? { addresses: this.remoteHost.addresses, code: this.remoteHost.code }
          : null,
      getRuntime: () => this.load(),
      hostRemote: (scope, address) => this.hostRemoteComputer({ address, scope }),
      killAll: async (scope) => {
        const key = this.scopeKey(scope);
        this.endControl(scope);
        if (this.localApi?.scopeKey === key) {
          const api = this.localApi;
          this.localApi = undefined;
          await api.server.stop();
        }
        const runtime = this.runtime;
        if (runtime) {
          runtime.abortScope(scope, 'PANABOT_KILLED');
        }
      },
      listAccountMemories: async (scope, fresh) =>
        (await this.load()).listAccountMemories(scope, undefined, fresh),
      openWhatsApp: async (scope) => {
        const { default: PanabotIntegrationsCtr } = await import('./PanabotIntegrationsCtr');
        const integrations = this.app.getController(PanabotIntegrationsCtr);
        await integrations.openWhatsApp({ scope });
      },
      saveAccountMemory: async (scope, text, kind) =>
        (await this.load()).remember(scope, text, kind),
      setLiveVoiceState: (state) => {
        this.liveVoiceState = state;
      },
      setPermissionLevel: (scope, level) => this.setComputerPermissionLevel({ level, scope }),
      startLocalApi: async (scope) => {
        const key = this.scopeKey(scope);
        if (this.localApi && this.localApi.scopeKey === key) {
          return { running: true, token: this.localApi.token, url: this.localApi.url };
        }
        if (this.localApi) {
          const prev = this.localApi;
          this.localApi = undefined;
          await prev.server.stop();
        }
        const runtime = await this.load();
        const server = new PanabotLocalApi({
          getRun: async (id) => runtime.withWorkspace(scope, ({ repo }) => repo.getRun(id) ?? null),
          ingestEvent: async (provider, payloadText) => {
            const matched = await runtime.withWorkspace(scope, ({ repo }) =>
              repo.eventWaits.matchAndResolve(provider, payloadText),
            );
            const runIds: string[] = [];
            for (const wait of matched) {
              const bot = await runtime.withWorkspace(scope, ({ repo }) => repo.getBot(wait.botId));
              if (!bot || bot.archived) continue;
              const next = await runtime.send(scope, {
                botId: wait.botId,
                commandId: randomUUID(),
                prompt: `[Event received: ${provider}]\nFilter matched: ${JSON.stringify(wait.eventFilter)}\nPayload:\n${payloadText.slice(0, 8000)}`,
                type: 'startRun',
              });
              const created = next.runs.findLast((r) => r.botId === wait.botId);
              if (created) runIds.push(created.id);
            }
            return { matched: matched.length, runIds };
          },
          listBots: async () =>
            runtime.withWorkspace(scope, ({ repo }) =>
              repo.snapshot().bots.map((b) => ({ id: b.id, model: b.model, name: b.name })),
            ),
          startRun: async ({ botId, prompt }) => {
            const commandId = randomUUID();
            const next = await runtime.send(scope, {
              botId,
              commandId,
              prompt,
              type: 'startRun',
            });
            const created =
              next.runs.findLast((r) => r.botId === botId && r.prompt === prompt) ??
              next.runs.at(-1);
            if (!created) throw new Error('PANABOT_LOCAL_ERROR');
            return { id: created.id };
          },
        });
        const started = await server.start(0);
        const url = `http://127.0.0.1:${started.port}`;
        this.localApi = { scopeKey: key, server, token: started.token, url };
        return { running: true, token: started.token, url };
      },
      stopLocalApi: async (scope) => {
        const key = this.scopeKey(scope);
        if (this.localApi && this.localApi.scopeKey === key) {
          const current = this.localApi;
          this.localApi = undefined;
          await current.server.stop();
        }
      },
      stopRemote: (scope) => {
        const key = this.scopeKey(scope);
        if (this.remoteHost && this.remoteHost.scopeKey === key) {
          this.remoteHost.stop();
          this.remoteHost = undefined;
        }
      },
    };
  }

  @IpcMethod()
  async parityState(input: {
    botId?: string;
    freshMemories?: boolean;
    includeMemories?: boolean;
    scope: PanabotScope;
  }): Promise<PanabotParityState> {
    return this.withWorkspace(input?.scope, (workspace) =>
      collectParityState(workspace, this.parityDeps(), {
        freshMemories: input?.freshMemories === true,
        includeMemories: input?.includeMemories !== false,
      }),
    );
  }

  @IpcMethod()
  async parityAction(input: {
    action: PanabotParityAction;
    botId?: string;
    scope: PanabotScope;
  }): Promise<unknown> {
    if (input?.action?.type === 'killAll') {
      this.assertCaller();
      try {
        const { readScope } = await import('@/modules/panabot/validation');
        const verifiedScope = readScope(input.scope);
        const runtime = await this.load();
        await runtime.model.authorize(verifiedScope);
        await this.parityDeps().killAll(verifiedScope);
        return { ok: true };
      } catch (error) {
        return safeFailure(error);
      }
    }
    return this.withWorkspace(input?.scope, (workspace, check) =>
      runParityAction(workspace, input.action, this.parityDeps(), check),
    );
  }

  @IpcMethod()
  async attachFile(input: Parameters<PanabotBridge['attachFile']>[0]) {
    return this.withWorkspace(input?.scope, async ({ files, repo }, check) => {
      const { attachmentExtensions, textExtensions } = await import('@/modules/panabot/files');
      check();
      const selection = await dialog.showOpenDialog(
        this.app.browserManager.getMainWindow().browserWindow,
        {
          filters: [
            { extensions: attachmentExtensions, name: 'All Supported Files' },
            { extensions: ['pdf', 'zip', ...textExtensions], name: 'Documents & Archives' },
            { extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'], name: 'Images' },
            { extensions: ['mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm'], name: 'Audio & Video' },
          ],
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
      const { binaryType } = await import('@/modules/panabot/files');
      const { readId } = await import('@/modules/panabot/validation');
      const id = readId(input.id);
      check();
      const artifact = input.kind === 'report' ? repo.getArtifact(id) : null;
      const attachment = input.kind === 'attachment' ? repo.getAttachment(id) : null;
      const file = attachment ?? artifact;
      if (!file) throw new Error('PANABOT_NOT_FOUND');
      const mime = binaryType(file.name);
      let content: string;
      let dataUrl: string | undefined;
      if (mime) {
        const bytes = attachment
          ? await files.attachmentBytes(id)
          : await files.reportBytes(artifact!);
        content = await files.binaryPreview(file, bytes);
        if (mime.startsWith('image/') && bytes.byteLength <= 8 * 1024 * 1024) {
          dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
        }
      } else if (attachment) {
        content = await files.content(id);
      } else {
        content = (await files.reportBytes(artifact!)).toString('utf8');
      }
      check();
      return {
        ...(dataUrl && { dataUrl }),
        ...(mime && { mimeType: mime }),
        text: content.slice(0, 16_000),
        truncated: content.length > 16_000,
      };
    });
  }

  @IpcMethod()
  async openArtifact(input: Parameters<PanabotBridge['openArtifact']>[0]) {
    return this.withWorkspace(input?.scope, async ({ repo, files }, check) => {
      const { binaryType } = await import('@/modules/panabot/files');
      const { readId } = await import('@/modules/panabot/validation');
      check();
      const artifact = repo.getArtifact(readId(input.id));
      if (!artifact) throw new Error('PANABOT_NOT_FOUND');
      const data = await files.reportBytes(artifact);
      check();
      if (data.byteLength !== artifact.size) throw new Error('PANABOT_FILE_CHANGED');
      const allowBinary = Boolean(binaryType(artifact.name));
      if (await shell.openPath(files.reportPath(artifact, allowBinary)))
        throw new Error('PANABOT_FILE_MISSING');
    });
  }
}
