import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { OFFICIAL_DEVICE_GATEWAY_URL } from '@lobechat/const/url';
import type { DeviceMetricsSampler } from '@lobechat/device-control/metrics';
import type {
  AgentRunRequestMessage,
  GatewayClient,
  MessageApiRequestMessage,
  RpcRequestMessage,
  SystemInfoRequestMessage,
  ToolCallRequestMessage,
} from '@lobechat/device-gateway-client';
import {
  type DeviceGatewayResolutionWithDefault,
  deviceGatewayServerKey,
  resolveDeviceGatewayEndpoint,
} from '@lobechat/device-gateway-client/endpoint';
import type { DeviceIdentity, IdentitySource } from '@lobechat/device-identity';
import type {
  GatewayConnectionError,
  GatewayConnectionState,
  GatewayConnectionStatus,
  GatewayConnectResult,
  GatewayEndpointInfo,
} from '@lobechat/electron-client-ipc';
import { createRuntimeProbeCache } from '@lobechat/heterogeneous-agents/runtimeProbeCache';
import { executeDeviceOperation } from '@lobechat/local-file-shell/shell';
import { powerSaveBlocker } from 'electron';

import { isDev } from '@/const/env';
import { getDesktopEnv } from '@/env';
import { getDesktopDeviceMetadata } from '@/utils/deviceMetadata';
import { createLogger } from '@/utils/logger';
import { getDesktopUserAgent } from '@/utils/user-agent';
import { safeGetPath } from '@/utils/user-path';

import type {
  AgentRunHandler,
  ConnectedHandler,
  DeviceRegistrar,
  McpCallHandler,
  MessageApiHandler,
  RpcHandler,
  ToolCallHandler,
} from './gatewayConnectionHandlers';
import { discoverDeviceGateway } from './gatewayDiscovery';
import { runGatewayMcpCall } from './gatewayMcpCall';
import { collectBundledCliAgentRuntimes, collectGatewaySystemInfo } from './gatewaySystemInfo';
import { prepareToolCallReply, serializeWireError, toWireResult } from './gatewayToolCallReply';
import { type GatewaySession, GatewayWorkspaceConnections } from './gatewayWorkspaceConnections';

export type { WorkspaceDeviceRegistration } from './gatewayConnectionHandlers';

const logger = createLogger('services:GatewayConnectionSrv');

/**
 * The socket drops about once an hour (Cloudflare moving the Durable Object,
 * edge link resets) and is back within ~2s. A drop that recovers inside this
 * window is not surfaced to the UI, so the device indicator doesn't flicker.
 */
const RECONNECT_UI_GRACE_MS = 5000;

const CANCELLED: GatewayConnectResult = {
  error: 'Connection attempt was superseded',
  success: false,
};

const describeResolutionFailure = (
  resolution: Extract<DeviceGatewayResolutionWithDefault, { ok: false }>,
): GatewayConnectionError => {
  switch (resolution.reason) {
    case 'discovery_failed': {
      return { code: 'config_unavailable', detail: resolution.detail };
    }
    case 'invalid_advertised_url':
    case 'invalid_manual':
    case 'invalid_override': {
      return { code: 'invalid_gateway_url', detail: resolution.detail };
    }
  }
};

/**
 * GatewayConnectionService
 *
 * Core business logic for managing WebSocket connection to the cloud device-gateway.
 * Extracted from GatewayConnectionCtr so other controllers can reuse connect/disconnect.
 */
export default class GatewayConnectionService extends GatewayWorkspaceConnections {
  private client: GatewayClient | null = null;
  private status: GatewayConnectionStatus = 'disconnected';
  private deviceId: string | null = null;
  private powerSaveBlockerId: number | null = null;
  /** Status last pushed to renderers; lags `status` during a transient drop. */
  private displayedStatus: GatewayConnectionStatus = 'disconnected';
  private displayedError: GatewayConnectionError | null = null;
  private statusBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
  /** Why the last attempt ended; cleared by the next attempt or a disconnect. */
  private connectionError: GatewayConnectionError | null = null;

  /**
   * Bumped by every new connection attempt and every disconnect (sign-out,
   * instance switch). An async step that resumes under an older generation
   * has been superseded and must not open or re-key anything.
   */
  private generation = 0;
  private discoveryAbort: AbortController | null = null;
  private pendingConnect: Promise<GatewayConnectResult> | null = null;

  private identitySource: IdentitySource | null = null;
  private identityCache: { identity: DeviceIdentity; userId: string } | null = null;

  /**
   * Bundled CLI capability probe. Each probe starts an Electron-as-node CLI plus a Codex
   * app-server handshake, while system info is requested during ordinary runs, so it is
   * probed once per connection (and refreshed after the cache lifetime).
   */
  private readonly agentRuntimes = createRuntimeProbeCache(collectBundledCliAgentRuntimes);

  private serverUrlProvider: (() => Promise<string | undefined>) | null = null;
  private tokenProvider: (() => Promise<string | null>) | null = null;
  private tokenRefresher: (() => Promise<{ error?: string; success: boolean }>) | null = null;
  private toolCallHandler: ToolCallHandler | null = null;
  private mcpCallHandler: McpCallHandler | null = null;
  private messageApiHandler: MessageApiHandler | null = null;
  private agentRunHandler: AgentRunHandler | null = null;
  private rpcHandler: RpcHandler | null = null;
  private deviceRegistrar: DeviceRegistrar | null = null;
  private connectedHandler: ConnectedHandler | null = null;
  /** The device id the current personal connection registered as. */
  private connectedDeviceId: string | null = null;
  /** Samples CPU / memory / load for the personal device while the connection is on. */
  private metricsSampler: { deviceId: string; sampler: DeviceMetricsSampler } | null = null;
  /**
   * Set once an `auth_failed` has already triggered a token refresh for the
   * current personal connection. Unlike `auth_expired`, `auth_failed` is
   * terminal inside the gateway client (it disconnects and switches the backoff
   * reconnect off), so the service is the only thing that can bring the socket
   * back — and this guard is what stops a refresh that keeps yielding a
   * rejected token from spinning forever. Cleared by a successful
   * authentication, or by a user-initiated connect.
   */
  private authRecoveryAttempted = false;
  // ─── Configuration ───

  /**
   * The server the desktop is signed in to. Read together with the token at the
   * start of every attempt, so discovery, the gateway and the credential all
   * belong to one login.
   */
  setServerUrlProvider(provider: () => Promise<string | undefined>) {
    this.serverUrlProvider = provider;
  }

  /**
   * Set token provider function (to decouple from RemoteServerConfigCtr)
   */
  setTokenProvider(provider: () => Promise<string | null>) {
    this.tokenProvider = provider;
  }

  /** Set token refresher function (for auth_expired handling) */
  setTokenRefresher(refresher: () => Promise<{ error?: string; success: boolean }>) {
    this.tokenRefresher = refresher;
  }

  /**
   * Push a freshly refreshed access token into the live personal connection.
   *
   * The gateway client captures its token at construction and replays that same
   * value on every backoff / heartbeat reconnect, while the access token is
   * refreshed elsewhere (AuthCtr's auto-refresh timer, not the gateway path).
   * Without this push, a token that roams past `exp` while the socket is
   * healthy is re-sent on the next reconnect, rejected with `auth_failed`, and
   * the device goes offline until the user intervenes.
   *
   * Only a token for the account this connection belongs to is taken: a new
   * sign-in also stores its token here first, and the sign-in itself rebuilds
   * the connection for its own server.
   */
  updatePersonalToken(token: string) {
    const session = this.session;
    if (!this.client || !session) return;
    if (this.extractUserIdFromToken(token) !== session.userId) return;
    this.client.updateToken(token);
  }

  /**
   * Set tool call handler (to route tool calls to LocalFileCtr/ShellCommandCtr)
   */
  setToolCallHandler(handler: ToolCallHandler) {
    this.toolCallHandler = handler;
  }

  /**
   * Set the MCP call handler (routes tunneled stdio MCP calls to McpCtr, which
   * spawns the local stdio server). Distinct from the builtin tool-call handler.
   */
  setMcpCallHandler(handler: McpCallHandler) {
    this.mcpCallHandler = handler;
  }

  setMessageApiHandler(handler: MessageApiHandler) {
    this.messageApiHandler = handler;
  }

  /**
   * Set the generic device-RPC handler (routes server-internal method calls such
   * as workspace-init to the relevant controller). Distinct from the tool-call
   * handler — these are never surfaced to the agent.
   */
  setRpcHandler(handler: RpcHandler) {
    this.rpcHandler = handler;
  }

  setAgentRunHandler(handler: AgentRunHandler) {
    this.agentRunHandler = handler;
  }

  /**
   * Persist this device to the server's device registry. Called on every
   * connect once the userId is known (deviceId is user-scoped), with the server
   * and token of that attempt so the row lands where the socket authenticates.
   */
  setDeviceRegistrar(registrar: DeviceRegistrar) {
    this.deviceRegistrar = registrar;
  }

  /**
   * Called each time the personal connection is (re)established — e.g. to run
   * the work that waited for this device while it was offline.
   */
  setConnectedHandler(handler: ConnectedHandler) {
    this.connectedHandler = handler;
  }

  // ─── Device ID ───

  /** Ensure a stored fallback id (pre-login device id until `resolveDeviceIdentity`). */
  loadOrCreateDeviceId() {
    const stored = this.app.storeManager.get('gatewayDeviceId') as string | undefined;
    if (stored) {
      this.deviceId = stored;
    } else {
      this.deviceId = randomUUID();
      this.app.storeManager.set('gatewayDeviceId', this.deviceId);
    }
    logger.debug(`Device ID: ${this.deviceId}`);
  }

  /**
   * Stable, user-scoped device id: hashes the OS machine id (stored UUID when
   * unavailable). Cached per user — machine-id reads are synchronous here.
   */
  async resolveDeviceIdentity(userId: string): Promise<DeviceIdentity> {
    let identity = this.identityCache?.userId === userId ? this.identityCache.identity : undefined;
    if (!identity) {
      const { deriveDeviceId } = await import('@lobechat/device-identity');
      const fallbackId = this.app.storeManager.get('gatewayDeviceId') as string | undefined;
      identity = deriveDeviceId(userId, { fallbackId });
      this.identityCache = { identity, userId };
    }
    this.deviceId = identity.deviceId;
    this.identitySource = identity.identitySource;
    return identity;
  }

  getDeviceId(): string {
    return this.deviceId || 'unknown';
  }

  /** Signed-in user's stable device id, derived locally; none while signed out. */
  async resolveCurrentDeviceId(): Promise<string | undefined> {
    const token = await this.tokenProvider?.();
    const userId = token ? this.extractUserIdFromToken(token) : undefined;
    return userId ? (await this.resolveDeviceIdentity(userId)).deviceId : undefined;
  }

  /**
   * Connection routing key — the gateway's stale-socket dedupe key, decoupled
   * from the stable `deviceId`. Reuses the persisted random UUID (historically
   * `gatewayDeviceId`, now used purely as the connectionId) so a reconnect of
   * this install replaces only its own previous socket, while a co-running
   * `lh connect` on the same machine (same deviceId, different connectionId)
   * stays connected.
   */
  getConnectionId(): string {
    let id = this.app.storeManager.get('gatewayDeviceId') as string | undefined;
    if (!id) {
      id = randomUUID();
      this.app.storeManager.set('gatewayDeviceId', id);
    }
    return id;
  }

  // ─── Connection Status ───

  getStatus(): GatewayConnectionStatus {
    return this.status;
  }

  /** Whether a device gateway URL is configured on this client. */
  async isConfigured(): Promise<boolean> {
    if (getDesktopEnv().DEVICE_GATEWAY_URL) return true;
    const info = await this.getEndpointInfo();
    return Boolean(info.endpoint?.url || info.manualUrl);
  }

  /** Status as shown in the UI — hides reconnects that recover quickly. */
  getDisplayedStatus(): GatewayConnectionStatus {
    return this.displayedStatus;
  }

  /** What the UI shows: the displayed status plus why the last attempt ended. */
  getDisplayedState(): GatewayConnectionState {
    return this.displayedError
      ? { error: this.displayedError, status: this.displayedStatus }
      : { status: this.displayedStatus };
  }

  getDeviceInfo() {
    return {
      deviceId: this.getDeviceId(),
      hostname: os.hostname(),
      platform: process.platform,
    };
  }

  /**
   * Whether a registry device id belongs to this physical desktop.
   *
   * A machine can be reachable through both its personal identity and one
   * derived identity per persisted workspace enrollment. Reconnect deep links
   * must accept all of those identities without waking a different machine.
   */
  async matchesDeviceId(deviceId: string): Promise<boolean> {
    if (this.getDeviceId() === deviceId) return true;

    const [serverUrl, token] = await Promise.all([
      this.serverUrlProvider?.(),
      this.tokenProvider?.(),
    ]);
    const userId = token ? this.extractUserIdFromToken(token) : undefined;
    if (userId) {
      const identity = await this.resolveDeviceIdentity(userId);
      if (identity.deviceId === deviceId) return true;
    }

    // Workspace identities are per machine, so a pre-scoping record still
    // identifies this computer; whether it is restored is decided on connect.
    const accountKey = this.toAccountKey(serverUrl, userId);
    const workspaceIds = new Set([
      ...(accountKey ? this.getPersistedWorkspaceEnrollments(accountKey) : []),
      ...this.getLegacyWorkspaceEnrollments(),
    ]);
    for (const workspaceId of workspaceIds) {
      const identity = await this.resolveWorkspaceDeviceIdentity(workspaceId);
      if (identity.deviceId === deviceId) return true;
    }

    return false;
  }

  // ─── Connection Logic ───

  /**
   * Start (or join) a connection for the current login. Startup auto-connect,
   * post-login connect, the toggle, deep-link reconnects and the auth refresh
   * all come through here, so they share discovery and the generation guard.
   */
  async connect(): Promise<GatewayConnectResult> {
    if (this.pendingConnect) return this.pendingConnect;
    if (this.status === 'connected' || this.status === 'connecting') {
      return { success: true };
    }
    // A user-initiated connect always gets a fresh retry budget — only the
    // automatic recoveries are rationed by the guard.
    this.authRecoveryAttempted = false;
    return this.startConnect();
  }

  /**
   * Drop everything bound to the previous login and connect afresh. Used after
   * a new sign-in, which may be another account or another server.
   */
  async restart(): Promise<GatewayConnectResult> {
    await this.disconnect();
    // A sign-in is a user-initiated connect: it gets a fresh auth_failed budget.
    this.authRecoveryAttempted = false;
    return this.startConnect();
  }

  /**
   * Close the personal and every workspace connection and invalidate whatever
   * was resolved for them: in-flight discovery is aborted and any attempt still
   * running resumes as stale, so a late answer can never reopen a socket — let
   * alone send this login's token to the previous server's gateway.
   */
  async disconnect(): Promise<{ success: boolean }> {
    this.invalidateAttempts();
    this.session = null;
    this.connectionError = null;

    // A user-initiated disconnect turns the device off, so stop sampling too —
    // the page then shows no data rather than "running but unreachable". The
    // samples since the last upload are pushed first (bounded), while the
    // socket is still open.
    await this.stopMetricsSampler({ flushTimeoutMs: 3000 });
    const client = this.client;
    this.client = null;
    await client?.disconnect();
    // Take the workspace share connections down with the personal one (the
    // device goes fully offline), but keep the persisted enrollments — the next
    // connect restores them.
    await this.closeAllWorkspaceClients();
    this.setStatus('disconnected');
    this.scheduleStatusBroadcast(this.status);
    return { success: true };
  }

  private startConnect(options?: { reuse?: GatewaySession }): Promise<GatewayConnectResult> {
    const attempt = this.doConnect(options).finally(() => {
      if (this.pendingConnect === attempt) this.pendingConnect = null;
    });
    this.pendingConnect = attempt;
    return attempt;
  }

  private invalidateAttempts(): number {
    this.generation += 1;
    this.discoveryAbort?.abort();
    this.discoveryAbort = null;
    this.pendingConnect = null;
    return this.generation;
  }

  private isStale(generation: number) {
    return generation !== this.generation;
  }

  /**
   * @param options.reuse Session of a connection being re-established (auth
   *   refresh). Its endpoint is kept when the login is unchanged, like the
   *   client's own short reconnects; a different server or account resolves
   *   again.
   */
  private async doConnect({
    reuse,
  }: { reuse?: GatewaySession } = {}): Promise<GatewayConnectResult> {
    const generation = this.invalidateAttempts();

    // Clean up any existing client
    if (this.client) {
      const previous = this.client;
      this.client = null;
      await previous.disconnect();
    }
    if (this.isStale(generation)) return CANCELLED;

    // Loading the server's config is part of connecting.
    this.connectionError = null;
    this.setStatus('connecting');

    if (!this.tokenProvider || !this.serverUrlProvider) {
      logger.warn('Cannot connect: no token provider configured');
      return this.failConnect(
        generation,
        { code: 'not_signed_in' },
        'No token provider configured',
      );
    }

    const [serverUrl, token] = await Promise.all([this.serverUrlProvider(), this.tokenProvider()]);
    if (this.isStale(generation)) return CANCELLED;

    if (!token) {
      logger.warn('Cannot connect: no access token');
      return this.failConnect(generation, { code: 'not_signed_in' }, 'No access token available');
    }

    const serverKey = serverUrl ? deviceGatewayServerKey(serverUrl) : undefined;
    if (!serverUrl || !serverKey) {
      logger.warn('Cannot connect: no remote server configured');
      return this.failConnect(generation, { code: 'not_signed_in' }, 'No remote server configured');
    }

    const userId = this.extractUserIdFromToken(token);
    const endpoint: DeviceGatewayResolutionWithDefault =
      reuse && reuse.serverKey === serverKey && reuse.userId === userId
        ? { endpoint: reuse.endpoint, ok: true }
        : await this.resolveEndpoint(serverUrl);
    if (this.isStale(generation)) return CANCELLED;

    // `in`, not `ok`: this project compiles without strictNullChecks, where a
    // boolean discriminant does not narrow.
    if ('reason' in endpoint) {
      const error = describeResolutionFailure(endpoint);
      logger.warn(
        `Cannot connect: device gateway for ${serverUrl} unresolved (${endpoint.reason}${endpoint.detail ? `: ${endpoint.detail}` : ''})`,
      );
      return this.failConnect(generation, error, `Device gateway unavailable: ${endpoint.reason}`);
    }

    const { url: gatewayUrl, source } = endpoint.endpoint;
    logger.info(
      `Connecting to device gateway: ${gatewayUrl} (${source}), server: ${serverUrl}, userId: ${userId || 'unknown'}`,
    );

    const session: GatewaySession = {
      accountKey: this.toAccountKey(serverUrl, userId),
      endpoint: endpoint.endpoint,
      serverKey,
      serverUrl,
      userId,
    };
    // Share connections are only kept across a reconnect of the same login to
    // the same gateway; anything else belongs to the previous session.
    if (this.session && !this.isSameSession(this.session, session)) {
      await this.closeAllWorkspaceClients();
      if (this.isStale(generation)) return CANCELLED;
    }
    this.session = session;

    // Resolve the stable, user-scoped device id and register with the server
    // registry before opening the WS, so the device row exists by the time the
    // gateway reports it online.
    if (userId) {
      const identity = await this.resolveDeviceIdentity(userId);
      if (this.isStale(generation)) return CANCELLED;
      this.connectedDeviceId = identity.deviceId;
      await this.deviceRegistrar?.(
        {
          architecture: os.arch(),
          deviceId: identity.deviceId,
          hostname: os.hostname(),
          identitySource: identity.identitySource,
          metadata: getDesktopDeviceMetadata(),
          platform: process.platform,
        },
        { serverUrl, token },
      ).catch((err) => {
        logger.warn(`Device registration failed (non-fatal): ${(err as Error).message}`);
      });
      if (this.isStale(generation)) return CANCELLED;
      await this.startMetricsSampler(identity.deviceId);
    }

    const { GatewayClient } = await import('@lobechat/device-gateway-client');
    if (this.isStale(generation)) return CANCELLED;

    const client = new GatewayClient({
      channel: isDev ? 'desktop-dev' : 'desktop',
      connectionId: this.getConnectionId(),
      deviceId: this.getDeviceId(),
      gatewayUrl,
      logger,
      serverUrl: session.serverUrl,
      token,
      userAgent: getDesktopUserAgent(),
      userId: userId || undefined,
    });

    this.setupClientEvents(client);
    this.client = client;

    await client.connect();

    // Re-open persisted workspace share connections once the personal
    // connection is up. Fire-and-forget: restore failures must never block or
    // fail the personal connect.
    void this.restoreWorkspaceEnrollments(session).catch((err) => {
      logger.warn('Workspace enrollment restore failed (non-fatal):', err);
    });

    return { success: true };
  }

  private failConnect(
    generation: number,
    error: GatewayConnectionError,
    message: string,
  ): GatewayConnectResult {
    if (this.isStale(generation)) return CANCELLED;
    this.connectionError = error;
    this.setStatus('disconnected');
    // The status may not have changed (e.g. failing before any socket), but
    // the reason did.
    this.scheduleStatusBroadcast(this.status);
    return { error: message, errorCode: error.code, success: false };
  }

  /**
   * Bind the shared request handlers. All request routing (tool calls / RPCs /
   * agent runs / system info) is identical for the personal connection and a
   * workspace share connection; only connection lifecycle differs — a workspace
   * scope skips global status broadcasting and refreshes its token by
   * re-minting a workspace connect token instead of refreshing the user token.
   */
  protected setupClientEvents(client: GatewayClient, scope?: { workspaceId: string }) {
    if (scope) {
      client.on('status_changed', (status) => {
        logger.info(`Workspace ${scope.workspaceId} connection status: ${status}`);
      });
    } else {
      // A replaced client still reports its own teardown; only the current one
      // speaks for the device.
      client.on('status_changed', (status) => {
        if (this.client === client) this.setStatus(status);
      });
    }

    client.on('tool_call_request', (request) => {
      this.handleToolCallRequest(request, client);
    });

    client.on('message_api_request', (request) => {
      this.handleMessageApiRequest(request, client);
    });

    client.on('system_info_request', (request) => {
      void this.handleSystemInfoRequest(client, request);
    });

    client.on('rpc_request', (request) => {
      this.handleRpcRequest(client, request);
    });

    client.on('agent_run_request', (request) => {
      this.handleAgentRunRequest(client, request, scope?.workspaceId);
    });

    client.on('auth_expired', () => {
      if (scope) {
        logger.warn(`Workspace ${scope.workspaceId} connect token expired, re-minting`);
        void this.handleWorkspaceAuthExpired(scope.workspaceId, client);
      } else {
        logger.warn('Received auth_expired, will reconnect with refreshed token');
        void this.handleAuthExpired(client);
      }
    });

    client.on('auth_failed', (reason) => {
      if (scope) {
        void this.handleWorkspaceAuthFailed(scope.workspaceId, client, reason);
      } else {
        void this.handleAuthFailed(client, reason);
      }
    });

    client.on('connected', () => {
      // A live authenticated socket is the reset point for the auth_failed
      // retry guards: the next rejection gets a fresh single retry. A replaced
      // client's late success says nothing about the current one.
      if (scope) {
        this.workspaceAuthRetried.delete(client);
        // A share connection has its own device id: drain what waited for it.
        const deviceId = client.currentDeviceId;
        if (deviceId)
          void this.connectedHandler?.({ deviceId, workspaceId: scope.workspaceId }).catch(
            (error) => logger.warn(`Connected handler failed: ${(error as Error).message}`),
          );
      } else if (this.client === client) {
        this.authRecoveryAttempted = false;
      }
    });

    client.on('replaced', () => {
      logger.warn(
        `Gateway connection${scope ? ` for workspace ${scope.workspaceId}` : ''} was taken over by another client with the same connection id; not reconnecting`,
      );
    });

    client.on('error', (error) => {
      logger.error('WebSocket error:', error.message);
    });
  }

  // ─── Auth Expired / Failed Handling ───

  /**
   * Refresh the user token and rebuild the personal connection for the same
   * login. A failed refresh settles on `disconnected` with the reason and waits
   * for the next user action or app start.
   */
  private async handleAuthExpired(client: GatewayClient) {
    if (this.client !== client) return;
    const generation = this.generation;
    const session = this.session;

    // Retire the expired client; its own teardown no longer speaks for the
    // device, which is reconnecting (a quick refresh stays hidden in the UI).
    this.client = null;
    this.setStatus('reconnecting');
    await client.disconnect();

    if (!this.tokenRefresher) {
      logger.error('No token refresher configured, cannot refresh the access token');
      this.setStatus('disconnected');
      return;
    }

    logger.info('Attempting token refresh before reconnect');
    const result = await this.tokenRefresher();
    // Signed out, switched server or reconnected meanwhile: that path owns the
    // connection now.
    if (this.isStale(generation)) return;

    if (result.success) {
      logger.info('Token refreshed, reconnecting');
      await this.startConnect({ reuse: session ?? undefined });
    } else {
      logger.error('Token refresh failed:', result.error);
      this.connectionError = { code: 'auth_failed', detail: result.error };
      this.setStatus('disconnected');
    }
  }

  /**
   * The gateway rejected our token outright (`auth_failed`). Unlike
   * `auth_expired` this is terminal inside the gateway client: it emits the
   * event and then calls `disconnect()`, which turns the backoff reconnect off.
   * With nobody listening the socket stayed down — and because the UI switch
   * reads the connection status, it surfaced as the switch turning itself off —
   * until the user toggled it or restarted the app.
   *
   * Refresh once and reconnect. {@link authRecoveryAttempted} keeps a refresh
   * that yields another rejected token (revoked grant, clock skew) from
   * looping; that second rejection is surfaced as a retryable error.
   */
  private async handleAuthFailed(client: GatewayClient, reason: string) {
    // A replaced or signed-out client's late verdict: not this connection's.
    if (this.client !== client) return;
    logger.warn(`Device gateway rejected the credential: ${reason}`);

    if (this.authRecoveryAttempted) {
      logger.error(
        `Authentication failed again after a token refresh (${reason}); staying disconnected until the next connect`,
      );
      this.connectionError = { code: 'auth_failed', detail: reason };
      this.setStatus('disconnected');
      return;
    }

    this.authRecoveryAttempted = true;
    logger.warn('Attempting token refresh before reconnect...');
    await this.handleAuthExpired(client);
  }

  // ─── System Info ───

  /**
   * Triggering workflow: gateway `system_info_request` -> handleSystemInfoRequest
   * -> {@link GatewayClient.sendSystemInfoResponse}, including desktop tool support.
   */
  private async handleSystemInfoRequest(client: GatewayClient, request: SystemInfoRequestMessage) {
    logger.info(`Received system_info_request: requestId=${request.requestId}`);
    try {
      client.sendSystemInfoResponse({
        requestId: request.requestId,
        result: { success: true, systemInfo: await collectGatewaySystemInfo(this.agentRuntimes) },
      });
    } catch (error) {
      // The gateway keeps the agent run parked until a correlated reply arrives,
      // so a failed collection must still answer instead of only logging.
      logger.error(`system_info_request failed: requestId=${request.requestId}`, error);
      client.sendSystemInfoResponse({ requestId: request.requestId, result: { success: false } });
    }
  }

  // ─── Generic Device RPC ───

  private async handleRpcRequest(client: GatewayClient, request: RpcRequestMessage) {
    const { method, params, requestId } = request;
    logger.info(`Received rpc_request: method=${method}, requestId=${requestId}`);

    if (!this.rpcHandler) {
      client.sendRpcResponse({
        requestId,
        result: { error: 'No RPC handler registered', success: false },
      });
      return;
    }

    try {
      const data = await this.rpcHandler(method, params);
      client.sendRpcResponse({ requestId, result: { data, success: true } });
    } catch (error) {
      logger.error(`rpc_request method=${method} failed:`, serializeWireError(error));
      client.sendRpcResponse({
        requestId,
        result: { error: serializeWireError(error), success: false },
      });
    }
  }

  // ─── Agent Run ───

  private handleAgentRunRequest = async (
    client: GatewayClient,
    request: AgentRunRequestMessage,
    connectionWorkspaceId?: string,
  ) => {
    logger.info(
      `Received agent_run_request: operationId=${request.operationId} type=${request.agentType}`,
    );

    if (!this.agentRunHandler) {
      logger.warn('No agent run handler configured, rejecting request');
      client.sendAgentRunAck({
        operationId: request.operationId,
        reason: 'no handler',
        status: 'rejected',
      });
      return;
    }

    // Topic scope for heteroIngest/heteroFinish. Prefer the explicit ingest
    // field, then a forwarded routing workspaceId, then the connection this
    // request arrived on (workspace enrollments). Older gateways omit both
    // payload fields; the workspace socket is still a reliable fallback.
    const workspaceId = request.ingestWorkspaceId ?? request.workspaceId ?? connectionWorkspaceId;
    const result = await this.agentRunHandler(
      workspaceId && workspaceId !== request.workspaceId ? { ...request, workspaceId } : request,
    );
    client.sendAgentRunAck({ operationId: request.operationId, ...result });
  };

  // ─── Tool Call Routing ───

  /** The live connection on `client`'s principal, after any reconnect or re-enroll. */
  private currentClientFor(client: GatewayClient): () => GatewayClient | null {
    for (const [workspaceId, current] of this.workspaceClients) {
      if (current === client) return () => this.workspaceClients.get(workspaceId) ?? null;
    }
    return () => this.client;
  }

  private handleToolCallRequest = async (
    request: ToolCallRequestMessage,
    client: GatewayClient,
  ) => {
    const { operationId, requestId, toolCall } = request;
    const { apiName, arguments: argsStr, identifier, params, type } = toolCall;

    logger.info(
      `Received tool call: apiName=${apiName}, requestId=${requestId}, type=${type ?? 'tool'}`,
    );

    // Time execution on the device, including Native cancellation/draining.
    const startedAt = performance.now();

    try {
      const result = await executeDeviceOperation({ apiName, operationId }, async () => {
        if (type === 'mcp') {
          // Tunneled stdio MCP call: route to the local MCP client (spawns the
          // stdio server). Routing is driven by the explicit `type` discriminator,
          // not by sniffing the payload — the builtin local-system tool switch
          // keys on `apiName` and has no MCP server context.
          const mcpCall = { apiName, arguments: argsStr, identifier, params };
          return runGatewayMcpCall(this.mcpCallHandler, client, mcpCall);
        } else {
          if (!this.toolCallHandler) {
            throw new Error('No tool call handler configured');
          }
          const args = JSON.parse(argsStr);
          return this.toolCallHandler(identifier, apiName, args);
        }
      });

      const wireResult = toWireResult(result, Math.round(performance.now() - startedAt));
      const reply = await prepareToolCallReply({
        getReporter: this.currentClientFor(client),
        logger,
        request,
        result: wireResult,
        runTool: (id, name, args) => this.toolCallHandler!(id, name, args),
      });

      client.sendToolCallResponse({ requestId, result: reply });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      logger.error(`Tool call failed: apiName=${apiName}, error=${errorMsg}`);

      client.sendToolCallResponse({
        requestId,
        result: {
          content: errorMsg,
          error: errorMsg,
          // A failure is timed too: a tool that took 30s to fail is as
          // interesting as one that took 30s to succeed.
          executionTimeMs: Math.round(performance.now() - startedAt),
          success: false,
        },
      });
    }
  };

  // ─── Message API Routing ───

  private handleMessageApiRequest = async (
    request: MessageApiRequestMessage,
    client: GatewayClient,
  ) => {
    const { requestId, api } = request;
    const { apiName, payload, platform } = api;

    logger.info(
      `Received message API request: platform=${platform}, apiName=${apiName}, requestId=${requestId}`,
    );

    try {
      if (!this.messageApiHandler) {
        throw new Error('No message API handler configured');
      }

      const result = await this.messageApiHandler(platform, apiName, payload);

      client.sendMessageApiResponse({
        requestId,
        result: {
          content: typeof result === 'string' ? result : JSON.stringify(result),
          success: true,
        },
      });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      logger.error(
        `Message API request failed: platform=${platform}, apiName=${apiName}, error=${errorMsg}`,
      );

      client.sendMessageApiResponse({
        requestId,
        result: {
          content: errorMsg,
          error: errorMsg,
          success: false,
        },
      });
    }
  };

  // ─── Power Save Blocker ───

  getKeepAwake(): boolean {
    return this.app.storeManager.get('gatewayKeepAwake', true);
  }

  setKeepAwake(enabled: boolean) {
    this.app.storeManager.set('gatewayKeepAwake', enabled);
    logger.info(`Keep awake while connected: ${enabled}`);
    this.syncPowerSaveBlocker();
  }

  /**
   * Hold the blocker for as long as the device is meant to be online — not
   * just while the socket is `connected`. Releasing it on every transient drop
   * (the socket blips every few tens of minutes) hands macOS a window to idle
   * sleep: with the default "sleep 1 minute after the display turns off" the
   * idle timer has long expired, so the machine sleeps before the ~2s reconnect
   * lands and stays offline until the user comes back. Only an explicit
   * disconnect (status settles on `disconnected`) or the user opting out lets
   * the system sleep again.
   */
  private syncPowerSaveBlocker() {
    if (this.status !== 'disconnected' && this.getKeepAwake()) {
      this.startPowerSaveBlocker();
    } else {
      this.stopPowerSaveBlocker();
    }
  }

  /**
   * 'prevent-app-suspension' keeps the system from idle-sleeping (and App Nap
   * from suspending the process) while still letting the display sleep.
   */
  private startPowerSaveBlocker() {
    if (this.powerSaveBlockerId !== null) return;
    this.powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    logger.info(`Power save blocker started (id=${this.powerSaveBlockerId})`);
  }

  private stopPowerSaveBlocker() {
    if (this.powerSaveBlockerId === null) return;
    powerSaveBlocker.stop(this.powerSaveBlockerId);
    logger.info(`Power save blocker stopped (id=${this.powerSaveBlockerId})`);
    this.powerSaveBlockerId = null;
  }

  // ─── Device Metrics ───

  /**
   * Keeps sampling across drops and reconnects (that stretch is what explains
   * a drop); only a new identity or an explicit disconnect replaces it.
   * Samples go to the device gateway (their only store) over the personal
   * connection, whichever client instance currently holds it.
   */
  private async startMetricsSampler(deviceId: string) {
    if (this.metricsSampler?.deviceId === deviceId) return;
    await this.stopMetricsSampler();

    const userData = safeGetPath('userData');
    const { DeviceMetricsSampler, deviceMetricsBacklogFileName, pushMetrics } =
      await import('@lobechat/device-control/metrics');
    const sampler = new DeviceMetricsSampler({
      isConnected: () => this.status === 'connected',
      logger: { warn: (msg) => logger.warn(msg) },
      storagePath: userData
        ? path.join(userData, 'device-metrics', deviceMetricsBacklogFileName(deviceId))
        : undefined,
      // Mirrored to the workspace-share connections so a shared device's
      // workspace row has the same history (the gateway stores per socket).
      upload: async (samples) => {
        if (!this.client) throw new Error('Gateway not connected');
        await pushMetrics(this.client, this.workspaceClients.values(), samples);
      },
    });
    this.metricsSampler = { deviceId, sampler };
    await sampler.start();
  }

  private async stopMetricsSampler(options?: { flushTimeoutMs?: number }) {
    const current = this.metricsSampler;
    this.metricsSampler = null;
    await current?.sampler.stop(options);
  }

  // ─── Status Broadcasting ───

  private setStatus(status: GatewayConnectionStatus) {
    if (this.status === status) return;

    logger.info(`Connection status: ${this.status} → ${status}`);
    this.status = status;

    // Upload what accrued while offline right away, not at the next tick.
    if (status === 'connected') {
      void this.metricsSampler?.sampler.flush();
      // A (re)connection reprobes the bundled CLI and warms the cache for the first request.
      this.agentRuntimes.invalidate();
      void this.agentRuntimes.get();
      const deviceId = this.connectedDeviceId;
      if (deviceId)
        void this.connectedHandler?.({ deviceId }).catch((error) => {
          logger.warn(`Connected handler failed (non-fatal): ${(error as Error).message}`);
        });
    }
    this.syncPowerSaveBlocker();
    this.scheduleStatusBroadcast(status);
  }

  private scheduleStatusBroadcast(status: GatewayConnectionStatus) {
    if (this.statusBroadcastTimer) {
      clearTimeout(this.statusBroadcastTimer);
      this.statusBroadcastTimer = null;
    }

    // Leaving `connected` for a reconnect: hold the UI on `connected` for a
    // grace period. An explicit `disconnected` is always shown immediately.
    const isTransientDrop =
      this.displayedStatus === 'connected' && status !== 'connected' && status !== 'disconnected';
    if (isTransientDrop) {
      this.statusBroadcastTimer = setTimeout(() => {
        this.statusBroadcastTimer = null;
        this.broadcastStatus(this.status);
      }, RECONNECT_UI_GRACE_MS);
      return;
    }

    this.broadcastStatus(status);
  }

  private broadcastStatus(status: GatewayConnectionStatus) {
    // The reason only means something once the attempt has ended.
    const error = status === 'disconnected' ? this.connectionError : null;
    if (this.displayedStatus === status && this.displayedError === error) return;
    this.displayedStatus = status;
    this.displayedError = error;
    this.app.browserManager.broadcastToAllWindows(
      'gatewayConnectionStatusChanged',
      this.getDisplayedState(),
    );
  }

  // ─── Gateway Address ───

  /**
   * Resolve the gateway for `serverUrl`, first match wins:
   *   1. `DEVICE_GATEWAY_URL` (dev: a local `wrangler dev` gateway), whatever
   *      its value
   *   2. the address saved in settings (`gatewayUrl`), unless it is the official
   *      gateway itself
   *   3. the address this server advertises
   *   4. the official gateway, when the server answered without one
   * The server is asked only for 3–4. A failed discovery is reported, never
   * replaced by the default: that would send this server's token elsewhere.
   */
  private async resolveEndpoint(serverUrl: string): Promise<DeviceGatewayResolutionWithDefault> {
    const controller = new AbortController();
    this.discoveryAbort = controller;
    try {
      return await resolveDeviceGatewayEndpoint({
        discover: () => discoverDeviceGateway(serverUrl, controller.signal),
        manualUrl: this.getSavedGatewayUrl(),
        officialGatewayUrl: OFFICIAL_DEVICE_GATEWAY_URL,
        override: getDesktopEnv().DEVICE_GATEWAY_URL,
      });
    } finally {
      if (this.discoveryAbort === controller) this.discoveryAbort = null;
    }
  }

  /**
   * The address saved in settings, or `undefined` when none is. Older installs
   * persisted the official gateway as a default, so that exact value reads as
   * unset without rewriting the stored value: the server's own
   * address, then the official gateway, apply.
   */
  private getSavedGatewayUrl(): string | undefined {
    const saved = this.app.storeManager.get('gatewayUrl');
    if (typeof saved !== 'string' || saved.trim() === '') return undefined;
    return saved === OFFICIAL_DEVICE_GATEWAY_URL ? undefined : saved;
  }

  /** The current server, the address saved in settings, and what the live connection uses. */
  async getEndpointInfo(): Promise<GatewayEndpointInfo> {
    const serverUrl = await this.serverUrlProvider?.();
    const serverKey = serverUrl ? deviceGatewayServerKey(serverUrl) : undefined;
    if (!serverUrl || !serverKey) return { manualUrl: this.getSavedGatewayUrl() };

    const session = this.session?.serverKey === serverKey ? this.session : null;
    return {
      endpoint: session ? { ...session.endpoint } : undefined,
      manualUrl: this.getSavedGatewayUrl(),
      serverUrl,
    };
  }

  // ─── Token Helpers ───

  /**
   * Extract userId (sub claim) from JWT without verification.
   * The token will be verified server-side; we just need the userId for routing.
   */
  private extractUserIdFromToken(token: string): string | null {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;

      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      return payload.sub || null;
    } catch {
      logger.warn('Failed to extract userId from JWT token');
      return null;
    }
  }
}
