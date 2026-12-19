import path from 'node:path';

import { app } from 'electron';

import type { PanabotBrowserSession } from '@/modules/panabot/browser/session';
import type { BrowserAutomationHandle } from '@/modules/panabot/browser/tools';
import type { Workspace } from '@/modules/panabot/runtime';
import type {
  PanabotBrowserBridge,
  PanabotBrowserHandle,
  PanabotBrowserTarget,
} from '~common/panabot/browser';
import type { PanabotAttachment, PanabotScope } from '~common/panabot/contracts';

import { ControllerModule, IpcMethod } from './index';
import PanabotCtr from './PanabotCtr';

type Input<K extends keyof PanabotBrowserBridge> = Parameters<PanabotBrowserBridge[K]>[0];
interface Entry {
  attachment?: { result: Promise<PanabotAttachment>; token: string };
  /** Last automation/UI use; idle entries are evicted before the limit bites (QA B06). */
  lastUsedAt: number;
  session: PanabotBrowserSession;
  target: PanabotBrowserTarget;
}

/** Idle browser sessions are evicted after this long when at the entry cap. */
const BROWSER_IDLE_EVICT_MS = 60_000;
const BROWSER_ENTRY_LIMIT = 8;

function key({ botId, scope }: PanabotBrowserTarget) {
  return JSON.stringify([scope.ownerKey, scope.organizationId, botId]);
}

export default class PanabotBrowserCtr extends ControllerModule implements PanabotBrowserBridge {
  static override readonly groupName = 'panabotBrowser';

  private entries = new Map<string, Entry>();
  private visible?: PanabotBrowserSession;
  private layoutGeneration = 0;

  private get guard() {
    return this.app.getController(PanabotCtr);
  }

  afterAppReady() {
    const unregisterReader = this.guard.registerBrowserReader({
      available: (scope, botId) => this.hasReadableSelectionFor(scope, botId),
      automation: (scope, botId) => this.ensureAutomationFor(scope, botId),
      read: (scope, botId) => this.readSelectedFor(scope, botId),
    });
    const unsubscribe = this.guard.onWorkspaceInterrupted((scope) => {
      for (const entry of this.entries.values()) {
        if (
          entry.target.scope.ownerKey === scope.ownerKey &&
          entry.target.scope.organizationId === scope.organizationId
        )
          this.remove(entry);
      }
    });
    app.once('before-quit', () => {
      unregisterReader();
      unsubscribe();
      for (const entry of this.entries.values()) this.remove(entry);
    });
  }

  async ensureAutomationFor(scope: PanabotScope, botId: string): Promise<BrowserAutomationHandle> {
    const target = { botId, scope };
    let entry = this.entries.get(key(target));
    if (!entry) {
      this.ensureCapacity();
      const { PanabotBrowserSession } = await import('@/modules/panabot/browser/session');
      const window = this.app.browserManager.getMainWindow().browserWindow;
      const baseDir =
        typeof app.getPath === 'function'
          ? app.getPath('userData')
          : (this.app.appStoragePath ?? '');
      const downloadsDir = baseDir ? path.join(baseDir, 'panabot', 'browser-downloads', botId) : '';
      entry = {
        lastUsedAt: Date.now(),
        session: new PanabotBrowserSession(window, target, { downloadsDir }),
        target,
      };
      this.entries.set(key(target), entry);
    }
    entry.lastUsedAt = Date.now();
    return entry.session;
  }

  hasReadableSelectionFor(scope: PanabotScope, botId: string) {
    return this.entries.get(key({ botId, scope }))?.session.hasReadableSelection() ?? false;
  }

  async readSelectedFor(scope: PanabotScope, botId: string) {
    const entry = this.entries.get(key({ botId, scope }));
    if (!entry?.session.hasReadableSelection()) throw new Error('PANABOT_BROWSER_NO_SELECTION');
    const { origin, text } = await entry.session.selection();
    if (this.entries.get(key({ botId, scope })) !== entry || !entry.session.hasReadableSelection())
      throw new Error('PANABOT_BROWSER_STALE');
    return { origin, text };
  }

  private remove(entry: Entry) {
    this.entries.delete(key(entry.target));
    if (entry.session === this.visible) this.visible = undefined;
    entry.session.close();
  }

  /**
   * QA B06: finished runs used to leave their browser entries behind forever,
   * so eight idle sessions blocked a ninth bot. Evict the least-recently-used
   * non-visible idle entry; never evict the visible or recently used one.
   */
  private evictIdleEntry(): boolean {
    const now = Date.now();
    let oldest: Entry | undefined;
    for (const entry of this.entries.values()) {
      if (entry.session === this.visible) continue;
      if (now - entry.lastUsedAt < BROWSER_IDLE_EVICT_MS) continue;
      if (!oldest || entry.lastUsedAt < oldest.lastUsedAt) oldest = entry;
    }
    if (!oldest) return false;
    this.remove(oldest);
    return true;
  }

  private ensureCapacity() {
    if (this.entries.size < BROWSER_ENTRY_LIMIT) return;
    if (!this.evictIdleEntry()) throw new Error('PANABOT_BROWSER_LIMIT');
  }

  private withTarget<T>(
    input: PanabotBrowserTarget,
    work: (target: PanabotBrowserTarget, check: () => void, workspace: Workspace) => T | Promise<T>,
  ) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const { repo, scope } = workspace;
      const { readId } = await import('@/modules/panabot/validation');
      check();
      const target = { botId: readId(input.botId), scope };
      const bot = repo.getBot(target.botId);
      if (!bot || bot.archived) {
        const existing = this.entries.get(key(target));
        if (existing) this.remove(existing);
        throw new Error('PANABOT_BROWSER_BOT');
      }
      const used = this.entries.get(key(target));
      if (used) used.lastUsedAt = Date.now();
      return work(target, check, workspace);
    });
  }

  private matching(input: PanabotBrowserHandle) {
    const entry = this.entries.get(key(input));
    if (!entry || entry.session.id !== input.id) throw new Error('PANABOT_BROWSER_CLOSED');
    return entry;
  }

  @IpcMethod()
  open(input: Input<'open'>) {
    return this.withTarget(input, async (target, check) => {
      const [{ browserAddress }, { PanabotBrowserSession }] = await Promise.all([
        import('@/modules/panabot/browser/policy'),
        import('@/modules/panabot/browser/session'),
      ]);
      const address = browserAddress(input.url);
      check();
      let entry = this.entries.get(key(target));
      if (!entry) {
        this.ensureCapacity();
        const window = this.app.browserManager.getMainWindow().browserWindow;
        const baseDir =
          typeof app.getPath === 'function'
            ? app.getPath('userData')
            : (this.app.appStoragePath ?? '');
        const downloadsDir = baseDir
          ? path.join(baseDir, 'panabot', 'browser-downloads', target.botId)
          : '';
        entry = {
          lastUsedAt: Date.now(),
          session: new PanabotBrowserSession(window, target, { downloadsDir }),
          target,
        };
        this.entries.set(key(target), entry);
      }
      entry.lastUsedAt = Date.now();
      try {
        entry.session.navigate(address.href);
        check();
        if (this.entries.get(key(target)) !== entry) throw new Error('PANABOT_BROWSER_CLOSED');
        return entry.session.state();
      } catch (error) {
        if (this.entries.get(key(target)) === entry) this.remove(entry);
        throw error;
      }
    });
  }

  @IpcMethod()
  state(input: Input<'state'>) {
    return this.withTarget(
      input,
      (target) => this.entries.get(key(target))?.session.state() ?? null,
    );
  }

  @IpcMethod()
  close(input: Input<'close'>) {
    return this.withTarget(input, (target) =>
      this.remove(this.matching({ ...target, id: input.id })),
    );
  }

  @IpcMethod()
  control(input: Input<'control'>) {
    return this.withTarget(input, async (target, check) => {
      if (input.owner !== 'assistant' && input.owner !== 'human')
        throw new Error('PANABOT_INVALID_INPUT');
      const { session } = this.matching({ ...target, id: input.id });
      // QA B02: an explicit UI takeover holds the page against bot actions
      // until control is handed back.
      session.control(input.owner, true);
      if (input.owner === 'assistant') await session.selection().catch(() => undefined);
      check();
      return session.state();
    });
  }

  @IpcMethod()
  selection(input: Input<'selection'>) {
    return this.withTarget(input, (target) =>
      this.matching({ ...target, id: input.id }).session.selection(),
    );
  }

  @IpcMethod()
  attachSelection(input: Input<'attachSelection'>) {
    return this.withTarget(input, async (target, check, { files, repo }) => {
      const entry = this.matching({ ...target, id: input.id });
      const excerpt = entry.session.reviewedExcerpt(input.token);
      if (entry.attachment?.token === excerpt.token) return entry.attachment.result;
      const save = async () => {
        const file = await files.importBrowserExcerpt(excerpt.origin, excerpt.text);
        try {
          check();
          entry.session.reviewedExcerpt(excerpt.token);
          repo.addAttachment(file);
          return file;
        } catch (error) {
          await files.discard(file.id, 'attachment');
          throw error;
        }
      };
      const result = save();
      entry.attachment = { result, token: excerpt.token };
      try {
        return await result;
      } catch (error) {
        if (entry.attachment?.result === result) entry.attachment = undefined;
        throw error;
      }
    });
  }

  @IpcMethod()
  async layout(input: Input<'layout'>) {
    this.guard.assertCaller();
    // Hide synchronously on tab/scope changes, even if identity is already unavailable.
    if (input?.bounds === null) {
      const entry = input?.scope && this.entries.get(key(input));
      if (entry?.session.id === input.id) {
        entry.session.layout(null);
        if (this.visible === entry.session) this.visible = undefined;
        this.layoutGeneration++;
      }
      return;
    }
    const generation = ++this.layoutGeneration;
    return this.withTarget(input, async (target, check) => {
      const { checkedViewport } = await import('@/modules/panabot/browser/policy');
      check();
      if (generation !== this.layoutGeneration) return;
      const { session } = this.matching({ ...target, id: input.id });
      const window = this.app.browserManager.getMainWindow().browserWindow;
      const bounds = checkedViewport(
        input.bounds,
        window.getContentSize(),
        window.webContents.getZoomFactor(),
      );
      if (this.visible !== session) this.visible?.layout(null);
      session.layout(bounds);
      this.visible = bounds ? session : undefined;
    });
  }
}
