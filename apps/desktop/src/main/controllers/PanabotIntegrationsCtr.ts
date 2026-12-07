import { dialog, safeStorage } from 'electron';

import {
  actionProvider,
  IntegrationActions,
  validateDraft,
} from '@/modules/panabot/integrations/actions';
import { panabotNativeConnectors } from '@/modules/panabot/integrations/connectors';
import { ActionLedger } from '@/modules/panabot/integrations/ledger';
import type { ScopedWhatsApp } from '@/modules/panabot/integrations/whatsapp';
import type { Workspace } from '@/modules/panabot/runtime';
import type { PanabotScope } from '~common/panabot/contracts';
import { type ActiveConnector, type PanabotIntegrationsBridge } from '~common/panabot/integrations';

import { ControllerModule, IpcMethod } from './index';
import PanabotCtr from './PanabotCtr';

type Input<K extends keyof PanabotIntegrationsBridge> = Parameters<PanabotIntegrationsBridge[K]>[0];

function providerId(value: unknown): ActiveConnector {
  if (
    typeof value !== 'string' ||
    value === 'whatsapp' ||
    !Object.hasOwn(panabotNativeConnectors, value)
  )
    throw new Error('PANABOT_CATALOG_UNAVAILABLE');
  return value as ActiveConnector;
}

export default class PanabotIntegrationsCtr
  extends ControllerModule
  implements PanabotIntegrationsBridge
{
  static override readonly groupName = 'panabotIntegrations';

  private readonly actionScopes = new Map<string, IntegrationActions>();
  private readonly pendingWrites = new Map<
    string,
    { scope: string; provider: string; alias: string; abort: AbortController }
  >();
  private watchingActions = false;

  private actionScope(scope: PanabotScope) {
    return JSON.stringify([scope.ownerKey, scope.organizationId]);
  }
  private actions(scope: PanabotScope) {
    const key = this.actionScope(scope);
    if (!this.watchingActions) {
      this.watchingActions = true;
      this.guard.onWorkspaceInterrupted((target) => {
        this.actionScopes.delete(this.actionScope(target));
        this.stopWrites(target);
      });
    }
    let actions = this.actionScopes.get(key);
    if (!actions) {
      actions = new IntegrationActions((target, options) => fetch(target, options));
      this.actionScopes.set(key, actions);
    }
    return actions;
  }

  private stopWrites(scope: PanabotScope, provider?: string, alias?: string) {
    const key = this.actionScope(scope);
    for (const pending of this.pendingWrites.values()) {
      if (
        pending.scope === key &&
        (!provider || pending.provider === provider) &&
        (!alias || pending.alias === alias)
      )
        pending.abort.abort();
    }
  }

  private whatsappLoading?: Promise<ScopedWhatsApp>;

  private whatsapp() {
    this.whatsappLoading ??= import('@/modules/panabot/integrations/whatsapp')
      .then(({ ScopedWhatsApp }) => {
        const manager = new ScopedWhatsApp();
        this.guard.onWorkspaceInterrupted((scope) => manager.close(scope));
        return manager;
      })
      .catch((error) => {
        this.whatsappLoading = undefined;
        throw error;
      });
    return this.whatsappLoading;
  }

  private get guard() {
    return this.app.getController(PanabotCtr);
  }

  private async vault(workspace: Workspace) {
    const { IntegrationVault } = await import('@/modules/panabot/integrations/vault');
    return new IntegrationVault(workspace.directory, safeStorage);
  }

  private async whileActive<T>(scope: PanabotScope, work: (signal: AbortSignal) => Promise<T>) {
    const controller = new AbortController();
    const stop = this.guard.onWorkspaceInterrupted((target) => {
      if (target.ownerKey === scope.ownerKey && target.organizationId === scope.organizationId)
        controller.abort();
    });
    try {
      return await work(controller.signal);
    } finally {
      stop();
    }
  }

  @IpcMethod()
  state(input: Input<'state'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const [{ catalogApps }, vault] = await Promise.all([
        import('@/modules/panabot/integrations/catalog'),
        this.vault(workspace),
      ]);
      check();
      const secureStorage = vault.available();
      return {
        apps: catalogApps,
        providers: panabotNativeConnectors,
        receipts: new ActionLedger(workspace.directory).recent(),
        ...(secureStorage ? vault.list() : { connections: [], credentials: [] }),
        secureStorage,
      };
    });
  }

  @IpcMethod()
  importSkillMarkdown(input: Input<'importSkillMarkdown'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const [{ readSelectedSkill }, { createVaultRedactor }] = await Promise.all([
        import('@/modules/panabot/integrations/skillMarkdown'),
        import('@/modules/panabot/integrations/vault'),
      ]);
      check();
      const picked = await dialog.showOpenDialog(
        this.app.browserManager.getMainWindow().browserWindow,
        { filters: [{ name: 'Markdown', extensions: ['md'] }], properties: ['openFile'] },
      );
      check();
      if (picked.canceled || picked.filePaths.length !== 1) return null;
      const redact = createVaultRedactor(workspace.directory, safeStorage);
      try {
        const { name, content } = readSelectedSkill(picked.filePaths[0]);
        return { name: redact(name), content: redact(content) };
      } catch {
        throw new Error('PANABOT_SKILL_FILE');
      }
    });
  }

  @IpcMethod()
  importCredential(input: Input<'importCredential'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const [vault, { readSelectedCredential }] = await Promise.all([
        this.vault(workspace),
        import('@/modules/panabot/integrations/vault'),
      ]);
      check();
      if (!vault.available()) throw new Error('PANABOT_KEYCHAIN_UNAVAILABLE');
      const selected = await dialog.showOpenDialog(
        this.app.browserManager.getMainWindow().browserWindow,
        { properties: ['openFile'] },
      );
      check();
      if (selected.canceled || selected.filePaths.length !== 1) return false;
      let token: string;
      try {
        token = readSelectedCredential(selected.filePaths[0]);
      } catch {
        throw new Error('PANABOT_CREDENTIAL_FILE');
      }
      vault.put(input.name, token);
      this.stopWrites(workspace.scope, undefined, input.name.trim());
      return true;
    });
  }

  @IpcMethod()
  removeCredential(input: Input<'removeCredential'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const vault = await this.vault(workspace);
      check();
      vault.remove(input.name);
      this.stopWrites(workspace.scope, undefined, input.name.trim());
    });
  }

  @IpcMethod()
  connect(input: Input<'connect'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const [vault, { IntegrationProviders }] = await Promise.all([
        this.vault(workspace),
        import('@/modules/panabot/integrations/providers'),
      ]);
      check();
      const provider = providerId(input.provider);
      const probe = vault.authorization(provider, input.credential);
      const [account] = await this.whileActive(workspace.scope, (signal) =>
        new IntegrationProviders().probe(
          provider,
          probe.secret.value,
          workspace.directory,
          'account',
          signal,
        ),
      );
      check();
      return vault.record(probe, account);
    });
  }

  @IpcMethod()
  disconnect(input: Input<'disconnect'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const vault = await this.vault(workspace);
      check();
      vault.disconnect(providerId(input.provider));
      this.stopWrites(workspace.scope, input.provider);
    });
  }

  @IpcMethod()
  listItems(input: Input<'listItems'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const [vault, { IntegrationProviders }] = await Promise.all([
        this.vault(workspace),
        import('@/modules/panabot/integrations/providers'),
      ]);
      check();
      const provider = providerId(input.provider);
      const probe = vault.authorization(provider);
      const items = await this.whileActive(workspace.scope, (signal) =>
        new IntegrationProviders().probe(
          provider,
          probe.secret.value,
          workspace.directory,
          'list',
          signal,
        ),
      );
      check();
      vault.validate(probe);
      return items;
    });
  }

  @IpcMethod()
  catalogTools(input: Input<'catalogTools'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const [{ catalogTools }, vault] = await Promise.all([
        import('@/modules/panabot/integrations/catalog'),
        this.vault(workspace),
      ]);
      check();
      const aliases = input.credentials ?? [];
      if (
        !Array.isArray(aliases) ||
        aliases.length > 2 ||
        aliases.some((alias) => typeof alias !== 'string')
      )
        throw new Error('PANABOT_CREDENTIAL_NAME');
      const secrets = aliases.map((alias) => vault.readSecret(alias));
      const items = await this.whileActive(workspace.scope, (signal) =>
        catalogTools(
          input.id,
          secrets.map((secret) => secret.value),
          fetch,
          signal,
        ),
      );
      check();
      if (secrets.some((secret) => vault.readSecret(secret.name).id !== secret.id))
        throw new Error('PANABOT_CONNECTION_CHANGED');
      return items;
    });
  }

  @IpcMethod()
  actionTargets(input: Input<'actionTargets'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const vault = await this.vault(workspace);
      check();
      const provider = actionProvider(input.provider);
      const probe = vault.authorization(provider);
      const binding = JSON.stringify([provider, probe.secret.id, probe.epoch]);
      const items = await this.whileActive(workspace.scope, (signal) =>
        this.actions(workspace.scope).enumerate(
          binding,
          provider,
          probe.secret.value,
          input.collectionId,
          signal,
        ),
      );
      check();
      vault.validate(probe);
      return items;
    });
  }

  @IpcMethod()
  sendAction(input: Input<'sendAction'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      validateDraft(input);
      const ledger = new ActionLedger(workspace.directory);
      const existing = ledger.existing(input);
      if (existing) return existing;
      const vault = await this.vault(workspace);
      check();
      const probe = vault.authorization(input.provider);
      const redact = vault.modelRedactor();
      if (redact(input.body) !== input.body || redact(input.title) !== input.title)
        throw new Error('PANABOT_ACTION_CREDENTIAL');
      const binding = JSON.stringify([input.provider, probe.secret.id, probe.epoch]);
      const actions = this.actions(workspace.scope);
      const target = actions.getTarget(binding, input.targetId);
      if (!ledger.claim(input, target.label + ' · ' + input.targetId))
        return ledger.existing(input)!;
      const abort = new AbortController();
      const scope = this.actionScope(workspace.scope);
      const pendingKey = JSON.stringify([scope, input.id]);
      this.pendingWrites.set(pendingKey, {
        abort,
        alias: probe.secret.name,
        provider: input.provider,
        scope,
      });
      try {
        await this.whileActive(workspace.scope, (interrupted) =>
          actions.send(
            binding,
            input,
            probe.secret.value,
            AbortSignal.any([interrupted, abort.signal]),
          ),
        );
        return ledger.finish(input.id, 'succeeded')!;
      } catch (error) {
        const code = error instanceof Error ? error.message : '';
        if (
          [
            'PANABOT_PROVIDER_AUTH',
            'PANABOT_PROVIDER_LIMIT',
            'PANABOT_PROVIDER_REJECTED',
            'PANABOT_PROVIDER_CONFLICT',
          ].includes(code) &&
          !abort.signal.aborted
        ) {
          return ledger.finish(input.id, 'failed', code)!;
        }
        return ledger.finish(input.id, 'needs_review', 'PANABOT_ACTION_UNCERTAIN')!;
      } finally {
        this.pendingWrites.delete(pendingKey);
      }
    });
  }

  @IpcMethod()
  cancelAction(input: Input<'cancelAction'>) {
    return this.guard.withWorkspace(input?.scope, (workspace) => {
      if (
        typeof input.id !== 'string' ||
        !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input.id)
      )
        throw new Error('PANABOT_ACTION_INVALID');
      new ActionLedger(workspace.directory).cancel(input.id);
      this.pendingWrites
        .get(JSON.stringify([this.actionScope(workspace.scope), input.id]))
        ?.abort.abort();
    });
  }

  @IpcMethod()
  catalogRead(input: Input<'catalogRead'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const { catalogRead } = await import('@/modules/panabot/integrations/catalog');
      check();
      return this.whileActive(workspace.scope, (signal) => catalogRead(input.id, fetch, signal));
    });
  }

  @IpcMethod()
  openWhatsApp(input: Input<'openWhatsApp'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const manager = await this.whatsapp();
      check();
      await manager.open(workspace.scope);
      check();
    });
  }

  @IpcMethod()
  clearWhatsApp(input: Input<'clearWhatsApp'>) {
    return this.guard.withWorkspace(input?.scope, async (workspace, check) => {
      const manager = await this.whatsapp();
      check();
      await manager.clear(workspace.scope);
    });
  }
}
