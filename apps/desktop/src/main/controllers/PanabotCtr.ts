import { existsSync } from 'node:fs';
import nodePath from 'node:path';

import { app, dialog, globalShortcut, powerMonitor, safeStorage, shell } from 'electron';

import type { WindowsComputerSession } from '@/modules/panabot/device/computer';
import type { BrowserReader, PanabotRuntime, Workspace } from '@/modules/panabot/runtime';
import { getIpcContext } from '@/utils/ipc/base';
import { netFetch } from '@/utils/net-fetch';
import type { PanabotBootstrap, PanabotBridge, PanabotScope } from '~common/panabot/contracts';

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
  private computer?: WindowsComputerSession;
  private computerPrompt?: { scope: PanabotScope };
  private readonly stopShortcut = 'Control+Alt+Shift+F12';

  private endControl() {
    this.computerPrompt = undefined;
    const current = this.computer;
    this.computer = undefined;
    if (current) {
      current.stop();
      globalShortcut.unregister(this.stopShortcut);
    }
  }

  private sameScope(first: PanabotScope | undefined, second: PanabotScope) {
    return (
      first && first.ownerKey === second.ownerKey && first.organizationId === second.organizationId
    );
  }

  @IpcMethod()
  async computerStatus({ scope }: Parameters<PanabotBridge['computerStatus']>[0]) {
    this.assertCaller();
    const current = this.computer;
    return {
      supported: process.platform === 'win32' && process.arch === 'x64',
      botId:
        current && !current.signal.aborted && this.sameScope(current.scope, scope)
          ? current.botId
          : null,
    };
  }

  @IpcMethod()
  async stopComputer({ scope }: Parameters<PanabotBridge['stopComputer']>[0]) {
    this.assertCaller();
    if (
      this.sameScope(this.computer?.scope, scope) ||
      this.sameScope(this.computerPrompt?.scope, scope)
    )
      this.endControl();
  }

  @IpcMethod()
  async startComputer({ scope, botId }: Parameters<PanabotBridge['startComputer']>[0]) {
    this.assertCaller();
    if (process.platform !== 'win32' || process.arch !== 'x64')
      throw new Error('PANABOT_COMPUTER_UNAVAILABLE');
    if (this.computerPrompt || this.computer) throw new Error('PANABOT_COMPUTER_BUSY');
    const ticket = { scope };
    this.computerPrompt = ticket;
    let started: WindowsComputerSession | undefined;
    try {
      return await this.withWorkspace(scope, async ({ repo }, check) => {
        const bot = repo.getBot(botId);
        if (!bot || bot.archived) throw new Error('PANABOT_NOT_FOUND');
        if (this.computerPrompt !== ticket) return false;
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
        });
        check();
        if (answer.response !== 1 || this.computerPrompt !== ticket) return false;
        const { WindowsComputerSession } = await import('@/modules/panabot/device/computer');
        check();
        if (this.computerPrompt !== ticket) return false;
        if (!globalShortcut.register(this.stopShortcut, () => this.endControl()))
          throw new Error('PANABOT_COMPUTER_SHORTCUT');
        started = new WindowsComputerSession(scope, botId);
        this.computer = started;
        started.signal.addEventListener(
          'abort',
          () => {
            if (this.computer === started) this.endControl();
          },
          { once: true },
        );
        await started.start();
        check();
        return !started.signal.aborted;
      });
    } catch (error) {
      if (started && this.computer === started) this.endControl();
      throw error;
    } finally {
      if (this.computerPrompt === ticket) this.computerPrompt = undefined;
    }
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
              this.computer?.matches(scope, run.botId) && run.createdAt >= this.computer.enabledAt
                ? this.computer
                : undefined,
          );
          this.runtime = runtime;
          runtime.onWorkspaceInterrupted((scope) => {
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
      return await (await this.load()).send(readScope(input?.scope), readCommand(input?.command));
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
