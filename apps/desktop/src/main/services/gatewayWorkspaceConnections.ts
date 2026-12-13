import type {
  EnrollWorkspaceParams,
  EnrollWorkspaceResult,
  UnenrollWorkspaceParams,
} from '@lobechat/device-control';
import type { GatewayClient } from '@lobechat/device-gateway-client';
import {
  type DeviceGatewayEndpoint,
  deviceGatewayServerKey,
} from '@lobechat/device-gateway-client/endpoint';

import { isDev } from '@/const/env';
import { createLogger } from '@/utils/logger';
import { getDesktopUserAgent } from '@/utils/user-agent';

import type { WorkspaceDeviceChecker, WorkspaceTokenProvider } from './gatewayConnectionHandlers';
import { ServiceModule } from './index';

const logger = createLogger('services:GatewayConnectionSrv');

/**
 * The context a personal connection was opened in. Workspace share connections
 * reuse it, so every socket of one session talks to the same gateway on behalf
 * of the same account; anything resolved for an older session is discarded.
 */
export interface GatewaySession {
  /** `<serverKey>#<userId>`: scopes persisted workspace enrollments. */
  accountKey?: string;
  endpoint: DeviceGatewayEndpoint;
  serverKey: string;
  serverUrl: string;
  userId: string | null;
}

export abstract class GatewayWorkspaceConnections extends ServiceModule {
  abstract getConnectionId(): string;
  protected abstract setupClientEvents(
    client: GatewayClient,
    scope?: { workspaceId: string },
  ): void;

  protected session: GatewaySession | null = null;
  private workspaceTokenProvider: WorkspaceTokenProvider | null = null;
  private workspaceDeviceChecker: WorkspaceDeviceChecker | null = null;

  /** Live workspace-share connections, keyed by workspaceId. */
  protected workspaceClients = new Map<string, GatewayClient>();
  /** Serializes enrollment restores per session so reconnect churn can't double-open sockets. */
  private workspaceRestoreFor: GatewaySession | null = null;
  /**
   * Workspace clients that already spent their single `auth_failed` retry. A
   * weak set on purpose: the retry budget is per client instance (a re-enroll
   * builds a new one), so entries must die with their client.
   */
  protected workspaceAuthRetried = new WeakSet<GatewayClient>();

  /**
   * Set the workspace connect-token minter used by share connections (startup
   * restore + token expiry). Injected by the controller, which owns the authed
   * server calls.
   */
  setWorkspaceTokenProvider(provider: WorkspaceTokenProvider) {
    this.workspaceTokenProvider = provider;
  }

  /**
   * Set the "is this workspace device row still registered?" probe used before
   * restoring a persisted enrollment, so a share revoked while the app was
   * offline doesn't come back as a ghost device.
   */
  setWorkspaceDeviceChecker(checker: WorkspaceDeviceChecker) {
    this.workspaceDeviceChecker = checker;
  }

  // ─── Workspace Share Connections ───
  //
  // The server shares this personal device into a workspace by sending an
  // `enrollWorkspace` RPC over the personal connection. The app then keeps a
  // second gateway connection per shared workspace — authenticated with a
  // short-lived workspace-device connect token and identified by the
  // workspace-derived deviceId — so the machine is simultaneously reachable as
  // a personal device and as a device of each shared workspace.

  /**
   * Handle the `enrollWorkspace` device RPC: open the share connection and
   * persist the enrollment, returning the derived identity so the SERVER can
   * register the workspace device row (the desktop never calls
   * `registerWorkspaceDevice` itself on this path).
   */
  async enrollWorkspace(params: EnrollWorkspaceParams): Promise<EnrollWorkspaceResult> {
    // Dry-run probe: return the derived identity so the server can detect an
    // existing enrollment (and ask for overwrite confirmation) without this
    // machine opening or persisting anything.
    if (params.identityOnly) return this.resolveWorkspaceDeviceIdentity(params.workspaceId);

    // The RPC arrives over the personal connection, so the share joins its
    // session: same gateway, persisted for the same account.
    const session = this.session;
    if (!session) throw new Error('Device gateway is not connected');

    const identity = await this.openWorkspaceClient(params.workspaceId, params.token, session);
    if (session.accountKey) this.persistWorkspaceEnrollment(session.accountKey, params.workspaceId);
    logger.info(`Enrolled into workspace ${params.workspaceId} as device ${identity.deviceId}`);
    return identity;
  }

  /**
   * Handle the `unenrollWorkspace` device RPC (share revoked): close the share
   * connection and drop the persisted auto-reconnect state. The instruction may
   * arrive on the workspace connection or the personal one — both route here.
   */
  async unenrollWorkspace(params: UnenrollWorkspaceParams): Promise<{ success: boolean }> {
    await this.closeWorkspaceClient(params.workspaceId);
    if (this.session?.accountKey) {
      this.removePersistedWorkspaceEnrollment(this.session.accountKey, params.workspaceId);
    }
    // The workspace identity is per machine, so a revoke also settles a
    // pre-scoping record of the same workspace.
    this.removeLegacyWorkspaceEnrollment(params.workspaceId);
    logger.info(`Unenrolled from workspace ${params.workspaceId}`);
    return { success: true };
  }

  async resolveWorkspaceDeviceId(workspaceId: string): Promise<string> {
    return (await this.resolveWorkspaceDeviceIdentity(workspaceId)).deviceId;
  }

  /**
   * Identity for a WORKSPACE share connection. MUST stay byte-compatible with
   * the CLI's `resolveWorkspaceDeviceIdentity` (apps/cli/src/device/register.ts):
   * both hash the `workspace:<id>` principal, so the same physical machine
   * enrolled into a workspace — via desktop share or `lh connect --workspace` —
   * resolves to one workspace device.
   */
  protected async resolveWorkspaceDeviceIdentity(
    workspaceId: string,
  ): Promise<EnrollWorkspaceResult> {
    const { deriveDeviceId, deriveScopedFallbackId } = await import('@lobechat/device-identity');
    // Fallback machines (no readable machine id) must still derive a STABLE
    // workspace id — the identity-only probe, the real enroll, and restore
    // checks each re-derive it. Namespace the persisted install UUID rather
    // than passing it raw: the raw UUID IS the personal deviceId on fallback
    // machines, and reusing it here would collide the two pools.
    const storedFallback = this.app.storeManager.get('gatewayDeviceId') as string | undefined;
    return deriveDeviceId(`workspace:${workspaceId}`, {
      fallbackId: storedFallback
        ? deriveScopedFallbackId(storedFallback, `workspace:${workspaceId}`)
        : undefined,
    });
  }

  private async openWorkspaceClient(
    workspaceId: string,
    token: string,
    session: GatewaySession,
  ): Promise<EnrollWorkspaceResult> {
    if (!session.endpoint.url) throw new Error('Missing workspace gateway endpoint');

    // Re-enroll replaces the previous share connection instead of stacking one.
    await this.closeWorkspaceClient(workspaceId);

    const identity = await this.resolveWorkspaceDeviceIdentity(workspaceId);

    const { GatewayClient } = await import('@lobechat/device-gateway-client');
    if (!this.isCurrentSession(session)) {
      throw new Error('Device gateway session changed while opening the share connection');
    }

    const client = new GatewayClient({
      channel: isDev ? 'desktop-dev' : 'desktop',
      // Reuse the install's connectionId: the gateway dedupes stale sockets per
      // principal, so the workspace connection only ever replaces its own
      // predecessor, never the personal socket.
      connectionId: this.getConnectionId(),
      deviceId: identity.deviceId,
      gatewayUrl: session.endpoint.url,
      logger,
      serverUrl: session.serverUrl,
      token,
      userAgent: getDesktopUserAgent(),
      userId: undefined,
      workspaceId,
    });

    this.setupClientEvents(client, { workspaceId });
    this.workspaceClients.set(workspaceId, client);

    await client.connect();
    return identity;
  }

  private async closeWorkspaceClient(workspaceId: string) {
    const client = this.workspaceClients.get(workspaceId);
    if (!client) return;
    this.workspaceClients.delete(workspaceId);
    await client.disconnect();
  }

  protected async closeAllWorkspaceClients() {
    for (const workspaceId of this.workspaceClients.keys()) {
      await this.closeWorkspaceClient(workspaceId);
    }
  }

  /**
   * Workspace share connections authenticate with a short-lived minted token,
   * not the user token — on expiry, re-mint via the injected provider and
   * reconnect in place. A failed re-mint (share/membership likely revoked)
   * closes the socket but keeps the persisted enrollment: the next startup's
   * restore path settles it against the server row.
   */
  protected async handleWorkspaceAuthExpired(workspaceId: string, client: GatewayClient) {
    const session = this.session;
    if (!session || this.workspaceClients.get(workspaceId) !== client) return;

    try {
      const token = await this.workspaceTokenProvider?.(workspaceId, session.serverUrl);
      // Signed out, switched server or replaced meanwhile: nothing to re-key.
      if (!this.isCurrentSession(session) || this.workspaceClients.get(workspaceId) !== client)
        return;
      if (!token) throw new Error('no workspace connect token available');
      client.updateToken(token);
      await client.reconnect();
    } catch (error) {
      logger.warn(`Workspace ${workspaceId} token re-mint failed, closing share:`, error);
      if (this.workspaceClients.get(workspaceId) === client) {
        await this.closeWorkspaceClient(workspaceId);
      }
    }
  }

  /**
   * A workspace share connection was rejected outright by the gateway. Recover
   * the same way as an expired connect token — re-mint and reconnect in place —
   * but only once per client instance, so a share that keeps being rejected
   * (revoked membership / revoked share) is closed instead of retried forever.
   * The persisted enrollment is kept: the next startup's restore path settles it
   * against the server row.
   */
  protected async handleWorkspaceAuthFailed(
    workspaceId: string,
    client: GatewayClient,
    reason: string,
  ) {
    // Closed, replaced or signed out meanwhile: not this share's verdict.
    if (this.workspaceClients.get(workspaceId) !== client) return;

    if (this.workspaceAuthRetried.has(client)) {
      logger.warn(
        `Workspace ${workspaceId} authentication failed again (${reason}), closing share connection`,
      );
      await this.closeWorkspaceClient(workspaceId);
      return;
    }

    this.workspaceAuthRetried.add(client);
    logger.warn(
      `Workspace ${workspaceId} authentication failed (${reason}), re-minting connect token`,
    );
    await this.handleWorkspaceAuthExpired(workspaceId, client);
  }

  /**
   * Re-open the share connections this account persisted in a previous run.
   * Before reconnecting, confirm the derived workspace deviceId still has a
   * registered row — the share may have been revoked while the app was offline
   * (the server can't deliver `unenrollWorkspace` to a dead socket), and
   * reconnecting anyway would resurrect the device as a ghost in the workspace
   * pool.
   *
   * Records from before enrollments were scoped carry no account. One is
   * adopted only when the server shows the signed-in user enrolled that row;
   * otherwise it is left alone, so another account's share is never reopened
   * under this login.
   */
  protected async restoreWorkspaceEnrollments(session: GatewaySession) {
    const { accountKey } = session;
    if (!accountKey) return;
    if (this.workspaceRestoreFor && this.isSameSession(this.workspaceRestoreFor, session)) return;
    this.workspaceRestoreFor = session;

    try {
      const owned = this.getPersistedWorkspaceEnrollments(accountKey);
      const candidates = [
        ...owned.map((workspaceId) => ({ legacy: false, workspaceId })),
        ...this.getLegacyWorkspaceEnrollments()
          .filter((workspaceId) => !owned.includes(workspaceId))
          .map((workspaceId) => ({ legacy: true, workspaceId })),
      ];

      for (const { legacy, workspaceId } of candidates) {
        if (!this.isCurrentSession(session)) return;
        // Already live (e.g. personal reconnect after auth refresh) — leave it.
        if (this.workspaceClients.has(workspaceId)) continue;

        try {
          const identity = await this.resolveWorkspaceDeviceIdentity(workspaceId);

          const registration = await this.workspaceDeviceChecker?.(
            workspaceId,
            identity.deviceId,
            session.serverUrl,
          );
          if (!this.isCurrentSession(session)) return;

          if (legacy) {
            if (
              !registration?.registered ||
              !session.userId ||
              registration.enrollerUserId !== session.userId
            ) {
              logger.info(
                `Workspace share ${workspaceId} predates account scoping and is not this account's, leaving it untouched`,
              );
              continue;
            }
            this.adoptLegacyWorkspaceEnrollment(accountKey, workspaceId);
          } else if (registration?.registered === false) {
            logger.info(
              `Workspace share ${workspaceId} was revoked while offline, clearing local enrollment`,
            );
            this.removePersistedWorkspaceEnrollment(accountKey, workspaceId);
            continue;
          }

          const token = await this.workspaceTokenProvider?.(workspaceId, session.serverUrl);
          if (!this.isCurrentSession(session)) return;
          if (!token) {
            logger.warn(`No connect token for workspace ${workspaceId}, skipping restore`);
            continue;
          }

          await this.openWorkspaceClient(workspaceId, token, session);
          logger.info(`Restored workspace share connection: ${workspaceId}`);
        } catch (error) {
          // Degraded by design: keep the record and retry on the next connect
          // rather than silently dropping the share on a transient failure.
          logger.warn(`Failed to restore workspace share ${workspaceId} (non-fatal):`, error);
        }
      }
    } finally {
      if (this.workspaceRestoreFor === session) this.workspaceRestoreFor = null;
    }
  }

  // ─── Workspace Enrollment Persistence ───

  protected toAccountKey(serverUrl: string | undefined, userId: string | null | undefined) {
    const serverKey = serverUrl ? deviceGatewayServerKey(serverUrl) : undefined;
    return serverKey && userId ? `${serverKey}#${userId}` : undefined;
  }

  private getEnrollmentsByAccount(): Record<string, string[]> {
    const stored = this.app.storeManager.get('gatewayWorkspaceEnrollmentsByAccount');
    return stored && typeof stored === 'object' ? stored : {};
  }

  protected getPersistedWorkspaceEnrollments(accountKey: string): string[] {
    const stored = this.getEnrollmentsByAccount()[accountKey];
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  }

  private setPersistedWorkspaceEnrollments(accountKey: string, workspaceIds: string[]) {
    const { [accountKey]: _previous, ...rest } = this.getEnrollmentsByAccount();
    this.app.storeManager.set(
      'gatewayWorkspaceEnrollmentsByAccount',
      workspaceIds.length > 0 ? { ...rest, [accountKey]: workspaceIds } : rest,
    );
  }

  private persistWorkspaceEnrollment(accountKey: string, workspaceId: string) {
    const current = this.getPersistedWorkspaceEnrollments(accountKey);
    if (current.includes(workspaceId)) return;
    this.setPersistedWorkspaceEnrollments(accountKey, [...current, workspaceId]);
  }

  private removePersistedWorkspaceEnrollment(accountKey: string, workspaceId: string) {
    const current = this.getPersistedWorkspaceEnrollments(accountKey);
    if (!current.includes(workspaceId)) return;
    this.setPersistedWorkspaceEnrollments(
      accountKey,
      current.filter((id) => id !== workspaceId),
    );
  }

  protected getLegacyWorkspaceEnrollments(): string[] {
    const stored = this.app.storeManager.get('gatewayWorkspaceEnrollments');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  }

  private removeLegacyWorkspaceEnrollment(workspaceId: string) {
    const current = this.getLegacyWorkspaceEnrollments();
    if (!current.includes(workspaceId)) return;
    const rest = current.filter((id) => id !== workspaceId);
    if (rest.length > 0) this.app.storeManager.set('gatewayWorkspaceEnrollments', rest);
    else this.app.storeManager.delete('gatewayWorkspaceEnrollments');
  }

  /** Move a pre-scoping record to the account the server confirmed owns it. */
  private adoptLegacyWorkspaceEnrollment(accountKey: string, workspaceId: string) {
    this.persistWorkspaceEnrollment(accountKey, workspaceId);
    this.removeLegacyWorkspaceEnrollment(workspaceId);
  }

  protected isSameSession(a: GatewaySession, b: GatewaySession) {
    return (
      a.serverKey === b.serverKey &&
      a.accountKey === b.accountKey &&
      a.endpoint.url === b.endpoint.url
    );
  }

  /** Whether work started for `session` may still act on the live connection. */
  private isCurrentSession(session: GatewaySession) {
    return this.session !== null && this.isSameSession(this.session, session);
  }
}
