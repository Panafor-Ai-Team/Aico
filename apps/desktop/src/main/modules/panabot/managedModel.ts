import { createHash } from 'node:crypto';

import {
  DEFAULT_PROVIDER,
  isManagedAutoModelId,
  MANAGED_AUTO_MODEL_ID,
  OPENROUTER_AUTO_DISPLAY_NAME,
} from '@lobechat/business-const';
import { parseToolCalls } from '@lobechat/model-runtime/helpers/parseToolCalls';
import { getLines, getMessages } from '@lobechat/utils/client/fetchEventSource/parse';
import { isAiModelVisible, isFreeAiModel } from 'model-bank/aiModel';
import { z } from 'zod';

import type {
  PanabotModel,
  PanabotModelReceipt,
  PanabotReasoningEffort,
  PanabotScope,
  PanabotWalletBalance,
  PanabotWalletCharge,
} from '~common/panabot/contracts';
import { extractRawToolCalls, readAssistantText } from '~common/panabot/responseText';

import {
  ACCOUNT_MEMORY_LAYERS,
  accountMemoryInput,
  type AccountMemoryLayer,
  type AccountMemoryProposal,
  formatAccountMemory,
  parseAccountMemoryList,
  saveAccountMemoryTool,
  type SharedAccountMemoryItem,
} from './accountMemory';
import {
  type CompatibleConnectorTool,
  type ConnectedConnectorSummary,
  findCompatibleConnectorTools,
  readCompatibleConnectorResult,
  readCompatibleConnectorTools,
  summarizeCompatibleConnectors,
} from './connectorCompatibility';
import type { ComputerTool } from './device/computer';
import type { AttachmentMediaPart } from './files';
import {
  billingHistoryLimit,
  type BillingUsageStatement,
  readBillingUsageStatement,
} from './usageCosts';

export interface DesktopAccount {
  getAccessToken: () => Promise<string | null>;
  getDesktopBootstrapIdentity: () => { isIdentityResolved: boolean; userId?: string };
  getRemoteServerUrl: () => Promise<string | undefined | null>;
  isTokenExpiringSoon: (buffer: number) => boolean;
  refreshAccessToken: () => Promise<{ success: boolean }>;
}

export class PanabotRunError extends Error {
  constructor(
    public readonly status: 'blocked' | 'failed' | 'needs_review',
    code: string,
    public readonly detail?: string,
  ) {
    super(code);
  }
}

const TRANSIENT_HTTP_STATUSES = new Set([408, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const CRITICAL_RETRY_PROCEDURES = new Set([
  'aicoBilling.getMyBillingSources',
  'aiModel.getAiProviderModelList',
  'generation.getGenerationStatus',
  'organization.getMine',
  'organization.getMyAllowedModels',
]);
const PRE_CONNECT_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function sanitizeErrorDetail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value
    .replaceAll(/\p{Cc}/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return clean ? clean.slice(0, 200) : undefined;
}

function errorCodeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') return direct;
  const cause = (error as { cause?: { code?: unknown } }).cause?.code;
  return typeof cause === 'string' ? cause : undefined;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('Aborted'));
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function readHttpErrorDetail(response: Response): Promise<string> {
  const prefix = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
  try {
    const raw = (await response.text()).slice(0, 4096).trim();
    if (!raw) return prefix;
    try {
      const parsed = JSON.parse(raw) as {
        body?: { error?: { message?: unknown }; message?: unknown };
        error?: { message?: unknown } | string;
        errorType?: unknown;
        message?: unknown;
      };
      const message =
        (typeof parsed.body?.message === 'string' && parsed.body.message) ||
        (typeof parsed.body?.error?.message === 'string' && parsed.body.error.message) ||
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.error === 'object' &&
          parsed.error &&
          typeof parsed.error.message === 'string' &&
          parsed.error.message) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.errorType === 'string' && parsed.errorType) ||
        '';
      const detail = sanitizeErrorDetail(message);
      return detail ? `${prefix}: ${detail}`.slice(0, 200) : prefix;
    } catch {
      const text = sanitizeErrorDetail(raw.replaceAll(/<[^>]+>/gu, ' '));
      return text ? `${prefix}: ${text}`.slice(0, 200) : prefix;
    }
  } catch {
    return prefix;
  }
}

class ConnectorProcedureUnavailable extends Error {}

const rpcError = z.object({ data: z.object({ code: z.string() }), message: z.string() });

function missingConnectorProcedure(payload: unknown, procedure: string) {
  const parsed = z
    .object({
      error: z.union([z.object({ json: rpcError }), rpcError]),
    })
    .safeParse(payload);
  if (!parsed.success) return false;
  const raw = parsed.data.error;
  const error = 'json' in raw ? raw.json : raw;
  return (
    error.data.code === 'NOT_FOUND' &&
    error.message === 'No procedure found on path "' + procedure + '"'
  );
}

const organizations = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string().optional(),
    status: z.string(),
  }),
);
const modelPricing = z
  .object({
    currency: z.enum(['CNY', 'USD']).default('USD'),
    units: z.array(
      z
        .object({
          name: z.enum(['textInput', 'textOutput']),
          rate: z.number().nonnegative(),
          strategy: z.literal('fixed'),
          unit: z.literal('millionTokens'),
        })
        .nullable()
        .catch(null),
    ),
  })
  .nullish()
  .catch(undefined);
const billing = z.object({
  sources: z.array(
    z.object({
      hasManagedKey: z.boolean().optional(),
      isActive: z.boolean().optional(),
      organizationId: z.string().optional(),
      remainingMicroUsd: z.string(),
      remainingPi: z
        .string()
        .regex(/^\d+(?:\.\d+)?$/u)
        .optional()
        .catch(undefined),
      source: z.string(),
      usageKnown: z.boolean().optional(),
    }),
  ),
  trialActive: z.boolean().optional(),
});

function findWalletSource(wallet: z.infer<typeof billing>, scope: PanabotScope) {
  return wallet.sources.find((item) =>
    scope.organizationId
      ? item.source === 'organization' && item.organizationId === scope.organizationId
      : item.source === 'personal',
  );
}

function walletBlockReason(wallet: z.infer<typeof billing>, scope: PanabotScope) {
  const source = findWalletSource(wallet, scope);
  if (!source || source.isActive === false) return 'PANABOT_BILLING_INACTIVE';
  const remaining = Number(source.remainingMicroUsd);
  const hasBudget = Number.isFinite(remaining) && remaining > 0;
  if (!hasBudget && (scope.organizationId || !wallet.trialActive)) return 'PANABOT_BILLING';
  if (source.hasManagedKey === false) return 'PANABOT_BILLING_KEY';
  return undefined;
}

function walletCharge(
  source: ReturnType<typeof findWalletSource>,
  costUsd: number | undefined,
): PanabotWalletCharge | undefined {
  const beforePi = Number(source?.remainingPi);
  if (!Number.isFinite(beforePi) || beforePi < 0) return undefined;
  if (costUsd === 0) return { beforePi, estimatedRemainingPi: beforePi };
  const remainingMicroUsd = Number(source?.remainingMicroUsd);
  const costMicroUsd = Math.round((costUsd ?? 0) * 1_000_000);
  if (
    !Number.isSafeInteger(remainingMicroUsd) ||
    remainingMicroUsd <= 0 ||
    !Number.isSafeInteger(costMicroUsd) ||
    costMicroUsd <= 0
  )
    return { beforePi };
  const afterPi = Math.round(
    beforePi * (Math.max(0, remainingMicroUsd - costMicroUsd) / remainingMicroUsd),
  );
  return { beforePi, estimatedRemainingPi: Math.min(beforePi, afterPi) };
}

function blocked(code: string, detail?: string): never {
  throw new PanabotRunError('blocked', code, detail);
}

export function billingScope(scope: PanabotScope, organizationId?: string): PanabotScope {
  if (organizationId === undefined || organizationId === scope.organizationId) return scope;
  // A personal conversation can use an organization wallet, while an organization's
  // local conversations remain confined to that organization's billing policy.
  if (scope.organizationId !== null) return blocked('PANABOT_SCOPE_DENIED');
  return { ...scope, organizationId };
}

function uncertain(detail?: string): never {
  throw new PanabotRunError('needs_review', 'PANABOT_REQUEST_UNCERTAIN', detail);
}

function normalizeServer(value: string | null | undefined): string | null {
  if (!value) return null;
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    !(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  return url.href.replace(/\/+$/, '');
}

// The backend verifies the signature. This check prevents a credential issued by the
// previous server from being sent to a new destination during an account switch.
function issuedFor(token: string | null, session: Session): boolean {
  if (!token) return false;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const claim = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const issuer = typeof claim.iss === 'string' ? normalizeServer(claim.iss) : null;
    return (
      (issuer === session.server || issuer === session.server + '/oidc') &&
      claim.sub === session.subject
    );
  } catch {
    return false;
  }
}

type ToolCalls = ReturnType<typeof parseToolCalls>;
export interface ModelMessage {
  content: string;
  desktopImage?: string;
  mediaParts?: AttachmentMediaPart[];
  role: 'assistant' | 'tool' | 'user' | 'system';
  tool_call_id?: string;
  tool_calls?: ToolCalls;
}
interface ModelTurn {
  calls: ToolCalls;
  finishReason?: string;
  hasRawToolCall?: boolean;
  resolvedModelId?: string;
  text: string;
  totalTokens?: number;
  usage?: PanabotModelReceipt['usage'];
  walletCharge?: PanabotWalletCharge;
}
interface ModelRequest {
  accountMemory?: () => Promise<{ extract: boolean; prompt: string } | undefined>;
  beforeSend: () => void;
  maxOutputTokens?: number;
  onText?: (text: string) => void;
  reasoningEffort?: PanabotReasoningEffort;
  tools?: ComputerTool[];
}
interface Session {
  ownerKey: string;
  server: string;
  subject: string;
}
type Member = { label: string; organizationId: string; slug?: string };

export function modelProvider(id: string) {
  const [prefix, model] = id.toLowerCase().split('/', 2);
  if (model && !['aico', 'cheapvibecode', 'openrouter'].includes(prefix)) return prefix;
  const name = model ?? prefix;
  if (/^(?:gpt|chatgpt|codex|o[1-9])/.test(name)) return 'openai';
  if (name.startsWith('claude')) return 'anthropic';
  if (/^(?:gemini|gemma)/.test(name)) return 'google';
  if (name.startsWith('grok')) return 'x-ai';
  if (name.startsWith('deepseek')) return 'deepseek';
  if (/^(?:qwen|qwq)/.test(name)) return 'qwen';
  if (name.startsWith('kimi')) return 'moonshotai';
  if (name.startsWith('glm')) return 'z-ai';
  if (name.startsWith('minimax')) return 'minimax';
  return '';
}

export class PanabotManagedModel {
  private members?: { expires: number; list: Member[]; ownerKey: string };
  private memoriesCache?: {
    expires: number;
    items: SharedAccountMemoryItem[];
    ownerKey: string;
  };
  private pendingStatement?: { ownerKey: string; request: Promise<BillingUsageStatement> };
  constructor(
    private readonly account: DesktopAccount,
    private readonly fetcher: typeof fetch,
  ) {}

  async identity(): Promise<Session | null> {
    const server = normalizeServer(await this.account.getRemoteServerUrl());
    const identity = this.account.getDesktopBootstrapIdentity();
    if (!server || !identity.isIdentityResolved || !identity.userId) return null;
    return {
      ownerKey: createHash('sha256')
        .update(JSON.stringify([server, identity.userId]))
        .digest('hex'),
      server,
      subject: identity.userId,
    };
  }

  private async credential(owner: string) {
    const session = await this.identity();
    if (!session || session.ownerKey !== owner) return blocked('PANABOT_SIGN_IN');
    if (!issuedFor(await this.account.getAccessToken(), session)) return blocked('PANABOT_SIGN_IN');
    if (
      this.account.isTokenExpiringSoon(30_000) &&
      !(await this.account.refreshAccessToken()).success
    )
      return blocked('PANABOT_SIGN_IN');
    const token = await this.account.getAccessToken();
    if (!token || !issuedFor(token, session) || (await this.identity())?.ownerKey !== owner)
      return blocked('PANABOT_SIGN_IN');
    return { server: session.server, token };
  }

  private async query(
    owner: string,
    procedure: string,
    input?: object,
    signal?: AbortSignal,
    method: 'GET' | 'POST' = 'GET',
    timeoutMs = 12_000,
    endpoint: 'lambda' | 'tools' = 'lambda',
  ): Promise<unknown> {
    const { server, token } = await this.credential(owner);
    const payload = input ? JSON.stringify({ json: input }) : undefined;
    const suffix = method === 'GET' && payload ? '?input=' + encodeURIComponent(payload) : '';
    const maxRetries = method === 'GET' && CRITICAL_RETRY_PROCEDURES.has(procedure) ? 2 : 0;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const response = await this.fetcher(
          server + '/trpc/' + endpoint + '/' + procedure + suffix,
          {
            ...(method === 'POST' && { body: payload }),
            credentials: 'omit',
            headers: {
              'Oidc-Auth': token,
              ...(method === 'POST' && { 'Content-Type': 'application/json' }),
            },
            method,
            redirect: 'error',
            signal: signal
              ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
              : AbortSignal.timeout(timeoutMs),
          },
        );
        if (response.status === 401 || response.status === 403)
          return blocked('PANABOT_SCOPE_DENIED');
        if (
          response.status === 404 &&
          (procedure === 'connector.listConnectedForPanabot' ||
            procedure === 'connector.searchForPanabot' ||
            procedure === 'connector.callForPanabot') &&
          missingConnectorProcedure(await response.json().catch(() => undefined), procedure)
        )
          throw new ConnectorProcedureUnavailable();
        if (
          TRANSIENT_HTTP_STATUSES.has(response.status) &&
          attempt < maxRetries &&
          !signal?.aborted
        ) {
          void response.body?.cancel().catch(() => {});
          await sleepWithAbort(attempt === 0 ? 250 : 600, signal);
          continue;
        }
        if (!response.ok)
          return blocked('PANABOT_UNAVAILABLE', `${procedure} HTTP ${response.status}`);
        const body = await response.json();
        if ((await this.identity())?.ownerKey !== owner) return blocked('PANABOT_SIGN_IN');
        if (!body.result?.data || !('json' in body.result.data))
          return blocked('PANABOT_UNAVAILABLE', `${procedure} malformed RPC body`);
        return body.result.data.json;
      } catch (error) {
        if (error instanceof PanabotRunError || error instanceof ConnectorProcedureUnavailable)
          throw error;
        if (attempt < maxRetries && !signal?.aborted) {
          await sleepWithAbort(attempt === 0 ? 250 : 600, signal).catch(() => {});
          if (!signal?.aborted) continue;
        }
        return blocked(
          'PANABOT_UNAVAILABLE',
          sanitizeErrorDetail(
            `${procedure}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    }
    return blocked('PANABOT_UNAVAILABLE');
  }

  private async compatibleConnectorTools(scope: PanabotScope, signal: AbortSignal) {
    return readCompatibleConnectorTools(
      await this.query(scope.ownerKey, 'connector.list', undefined, signal),
    );
  }

  async findConnectorTools(scope: PanabotScope, query: string, signal: AbortSignal) {
    try {
      return await this.query(
        scope.ownerKey,
        'connector.searchForPanabot',
        { organizationId: scope.organizationId, query },
        signal,
      );
    } catch (error) {
      if (!(error instanceof ConnectorProcedureUnavailable)) throw error;
      signal.throwIfAborted();
      // Older servers do not validate PanaBot's organization-to-workspace mapping.
      if (scope.organizationId) return { status: 'server_update_required' };
      return findCompatibleConnectorTools(
        await this.compatibleConnectorTools(scope, signal),
        query,
      );
    }
  }

  async callConnectorTool(
    scope: PanabotScope,
    input: { approved?: boolean; args: Record<string, unknown>; toolId: string },
    signal: AbortSignal,
  ) {
    try {
      return await this.query(
        scope.ownerKey,
        'connector.callForPanabot',
        { ...input, organizationId: scope.organizationId },
        signal,
        'POST',
        60_000,
      );
    } catch (error) {
      if (!(error instanceof ConnectorProcedureUnavailable)) throw error;
      signal.throwIfAborted();
      if (scope.organizationId) return { status: 'unavailable' };
      // Resolve the id from freshly authorized account data on every invocation,
      // including the second invocation after a user approves an individual call.
      const tool = (await this.compatibleConnectorTools(scope, signal)).find(
        ({ id }) => id === input.toolId,
      );
      if (!tool) return { status: 'unavailable' };
      if (tool.requiresApproval && input.approved !== true)
        return { connector: tool.connector, name: tool.name, status: 'approval_required' };
      const result = await this.executeCompatibleTool(scope.ownerKey, tool, input.args, signal);
      return readCompatibleConnectorResult(tool.name, result);
    }
  }

  private executeCompatibleTool(
    ownerKey: string,
    tool: CompatibleConnectorTool,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    if (tool.transport === 'composio')
      return this.query(
        ownerKey,
        'composio.executeAction',
        { identifier: tool.identifier, toolArgs: args, toolSlug: tool.name },
        signal,
        'POST',
        60_000,
        'tools',
      );
    return this.query(
      ownerKey,
      'connector.callTool',
      { args: JSON.stringify(args), identifier: tool.identifier, toolName: tool.name },
      signal,
      'POST',
      60_000,
    );
  }

  async listConnectedConnectors(
    scope: PanabotScope,
    signal: AbortSignal,
  ): Promise<ConnectedConnectorSummary[]> {
    const schema = z.array(
      z.object({
        identifier: z.string(),
        name: z.string(),
        sampleTools: z.array(z.string()),
        toolCount: z.number().int().nonnegative(),
      }),
    );
    try {
      const result = await this.query(
        scope.ownerKey,
        'connector.listConnectedForPanabot',
        { organizationId: scope.organizationId },
        signal,
        'GET',
        4_000,
      );
      const parsed = schema.safeParse(result);
      return parsed.success ? parsed.data : [];
    } catch (error) {
      if (!(error instanceof ConnectorProcedureUnavailable)) return [];
      signal.throwIfAborted();
      if (scope.organizationId) return [];
      try {
        return summarizeCompatibleConnectors(await this.compatibleConnectorTools(scope, signal));
      } catch {
        return [];
      }
    }
  }

  private async resolveMediaModel(
    scope: PanabotScope,
    type: 'image' | 'video',
    signal: AbortSignal,
  ): Promise<string | null> {
    const catalog = z
      .array(
        z.object({
          enabled: z.boolean().nullish(),
          id: z.string(),
          type: z.string().nullish(),
          visible: z.boolean().optional(),
        }),
      )
      .safeParse(
        await this.query(
          scope.ownerKey,
          'aiModel.getAiProviderModelList',
          { id: DEFAULT_PROVIDER },
          signal,
        ),
      );
    if (!catalog.success) return null;
    let allowed: Set<string> | undefined;
    if (scope.organizationId) {
      const grants = z
        .object({ modelIds: z.array(z.string()) })
        .safeParse(
          await this.query(
            scope.ownerKey,
            'organization.getMyAllowedModels',
            { organizationId: scope.organizationId },
            signal,
          ),
        );
      if (!grants.success) return null;
      allowed = new Set(grants.data.modelIds);
    }
    const candidate = catalog.data.find(
      (row) =>
        row.type === type &&
        row.enabled !== false &&
        isAiModelVisible(row) &&
        (!allowed || allowed.has(row.id)),
    );
    return candidate?.id ?? null;
  }

  private async pollGenerationStatus(
    scope: PanabotScope,
    asyncTaskId: string,
    generationId: string,
    maxWaitMs: number,
    signal: AbortSignal,
  ): Promise<{ error?: string; status: 'completed' | 'failed' | 'timeout'; url?: string }> {
    const deadline = Date.now() + maxWaitMs;
    let delayMs = 1_500;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          },
          Math.min(delayMs, Math.max(50, deadline - Date.now())),
        );
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason ?? new Error('Aborted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      });
      delayMs = Math.min(5_000, Math.round(delayMs * 1.4));
      const polled = (await this.query(
        scope.ownerKey,
        'generation.getGenerationStatus',
        { asyncTaskId, generationId },
        signal,
        'GET',
        15_000,
      )) as
        | {
            error?: { body?: { detail?: string }; name?: string } | null;
            generation?: { asset?: { url?: string } | null } | null;
            status?: string;
          }
        | undefined;
      const status = polled?.status?.toLowerCase();
      if (status === 'success') {
        const url = polled?.generation?.asset?.url;
        return url ? { status: 'completed', url } : { error: 'EMPTY_ASSET', status: 'failed' };
      }
      if (status === 'error') {
        const errDetail = polled?.error?.body?.detail ?? polled?.error?.name ?? 'GENERATION_FAILED';
        return { error: String(errDetail).slice(0, 200), status: 'failed' };
      }
    }
    return { status: 'timeout' };
  }

  private async fetchGeneratedImageBytes(
    ownerKey: string,
    rawUrl: string,
    signal: AbortSignal,
  ): Promise<{ bytes: Buffer; mimeType: string } | undefined> {
    try {
      const { server, token } = await this.credential(ownerKey);
      const parsed = new URL(rawUrl, server);
      const serverOrigin = new URL(server).origin;
      const isSameOrigin = parsed.origin === serverOrigin;
      if (!isSameOrigin && parsed.protocol !== 'https:') return undefined;
      if (parsed.username || parsed.password) return undefined;
      const res = await this.fetcher(parsed.href, {
        credentials: 'omit',
        headers: isSameOrigin ? { 'Oidc-Auth': token } : undefined,
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      });
      if (!res.ok) return undefined;
      const mimeType = (res.headers.get('content-type') ?? 'image/png').split(';')[0]!.trim();
      if (!mimeType.startsWith('image/')) return undefined;
      const maxBytes = 15 * 1024 * 1024;
      const contentLen = Number(res.headers.get('content-length') ?? 0);
      if (Number.isFinite(contentLen) && contentLen > maxBytes) return undefined;
      const arr = new Uint8Array(await res.arrayBuffer());
      if (arr.byteLength === 0 || arr.byteLength > maxBytes) return undefined;
      return { bytes: Buffer.from(arr), mimeType };
    } catch {
      return undefined;
    }
  }

  async generateImage(
    scope: PanabotScope,
    prompt: string,
    aspectRatio: string,
    signal: AbortSignal,
  ): Promise<{
    bytes?: Buffer;
    error?: string;
    mimeType?: string;
    status: string;
    url?: string;
  }> {
    await this.authorize(scope, true, signal);
    try {
      const modelId = await this.resolveMediaModel(scope, 'image', signal);
      if (!modelId) return { error: 'NO_IMAGE_MODEL_AVAILABLE', status: 'unavailable' };
      const topic = (await this.query(
        scope.ownerKey,
        'generationTopic.createTopic',
        { type: 'image' },
        signal,
        'POST',
        30_000,
      )) as { id?: string } | string | undefined;
      const generationTopicId = typeof topic === 'string' ? topic : topic?.id;
      if (!generationTopicId) return { status: 'unavailable' };
      const aicoBilling = scope.organizationId
        ? { organizationId: scope.organizationId, source: 'organization' as const }
        : { source: 'personal' as const };
      const result = (await this.query(
        scope.ownerKey,
        'image.createImage',
        {
          aicoBilling,
          generationTopicId,
          imageNum: 1,
          model: modelId,
          params: { aspectRatio, prompt },
          provider: DEFAULT_PROVIDER,
        },
        signal,
        'POST',
        60_000,
      )) as
        | {
            data?: {
              generations?: Array<{
                asset?: { url?: string } | null;
                asyncTaskId?: string | null;
                id?: string;
              }>;
              url?: string;
            };
            url?: string;
          }
        | undefined;
      const immediateUrl =
        result?.url ??
        result?.data?.url ??
        result?.data?.generations?.find((g) => g.asset?.url)?.asset?.url;
      let finalUrl = immediateUrl;
      if (!finalUrl) {
        const gen = result?.data?.generations?.[0];
        if (gen?.id && gen?.asyncTaskId) {
          const polled = await this.pollGenerationStatus(
            scope,
            gen.asyncTaskId,
            gen.id,
            120_000,
            signal,
          );
          if (polled.status === 'failed') {
            return { error: polled.error, status: 'failed' };
          }
          if (polled.status === 'timeout') {
            return { status: 'queued' };
          }
          finalUrl = polled.url;
        }
      }
      if (!finalUrl) return { status: 'queued' };
      const downloaded = await this.fetchGeneratedImageBytes(scope.ownerKey, finalUrl, signal);
      return {
        ...(downloaded && { bytes: downloaded.bytes, mimeType: downloaded.mimeType }),
        status: 'completed',
        url: finalUrl,
      };
    } catch (error) {
      if (signal.aborted) throw error;
      return { status: 'unavailable' };
    }
  }

  async generateVideo(
    scope: PanabotScope,
    prompt: string,
    durationSeconds: number,
    signal: AbortSignal,
  ): Promise<{ error?: string; status: string; taskId?: string; url?: string }> {
    await this.authorize(scope, true, signal);
    try {
      const modelId = await this.resolveMediaModel(scope, 'video', signal);
      if (!modelId) return { error: 'NO_VIDEO_MODEL_AVAILABLE', status: 'unavailable' };
      const topic = (await this.query(
        scope.ownerKey,
        'generationTopic.createTopic',
        { type: 'video' },
        signal,
        'POST',
        30_000,
      )) as { id?: string } | string | undefined;
      const generationTopicId = typeof topic === 'string' ? topic : topic?.id;
      if (!generationTopicId) return { status: 'unavailable' };
      const aicoBilling = scope.organizationId
        ? { organizationId: scope.organizationId, source: 'organization' as const }
        : { source: 'personal' as const };
      const result = (await this.query(
        scope.ownerKey,
        'video.createVideo',
        {
          aicoBilling,
          generationTopicId,
          model: modelId,
          params: { duration: durationSeconds, prompt },
          provider: DEFAULT_PROVIDER,
        },
        signal,
        'POST',
        60_000,
      )) as
        | {
            data?: {
              batch?: { id?: string };
              generations?: Array<{
                asset?: { url?: string } | null;
                asyncTaskId?: string | null;
                id?: string;
              }>;
            };
            id?: string;
            taskId?: string;
            url?: string;
          }
        | undefined;
      const gen = result?.data?.generations?.[0];
      const taskId = result?.taskId ?? gen?.asyncTaskId ?? result?.id ?? result?.data?.batch?.id;
      let finalUrl = result?.url ?? gen?.asset?.url ?? undefined;
      if (!finalUrl && gen?.id && gen?.asyncTaskId) {
        const polled = await this.pollGenerationStatus(
          scope,
          gen.asyncTaskId,
          gen.id,
          240_000,
          signal,
        );
        if (polled.status === 'failed') {
          return {
            error: polled.error,
            status: 'failed',
            ...(taskId ? { taskId } : {}),
          };
        }
        if (polled.status === 'completed') finalUrl = polled.url;
      }
      return {
        status: finalUrl ? 'completed' : 'queued',
        ...(taskId ? { taskId } : {}),
        ...(finalUrl && { url: finalUrl }),
      };
    } catch (error) {
      if (signal.aborted) throw error;
      return { status: 'unavailable' };
    }
  }

  async readAccountMemory(
    scope: PanabotScope,
    query: string,
    signal: AbortSignal,
    sanitize: (text: string) => string,
  ) {
    if (!query) return;
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
    try {
      const notes = await this.query(
        scope.ownerKey,
        'userMemories.toolSearchMemory',
        {
          queries: [query],
          topK: { activities: 0, contexts: 2, experiences: 2, identities: 2, preferences: 2 },
        },
        bounded,
      );
      const persona = await this.query(
        scope.ownerKey,
        'userMemory.getPersona',
        undefined,
        bounded,
      ).catch(() => null);
      return formatAccountMemory(notes, persona, sanitize);
    } catch {
      return undefined;
    }
  }

  async saveAccountMemory(
    scope: PanabotScope,
    text: string,
    kind: AccountMemoryProposal['kind'] = 'context',
    signal?: AbortSignal,
    tags: string[] = [],
  ) {
    const result = await this.query(
      scope.ownerKey,
      kind === 'context'
        ? 'userMemories.toolAddContextMemory'
        : 'userMemories.toolAddPreferenceMemory',
      accountMemoryInput(text, kind, tags),
      signal,
      'POST',
    );
    if (z.object({ success: z.literal(true) }).safeParse(result).success) {
      if (this.memoriesCache?.ownerKey === scope.ownerKey) this.memoriesCache = undefined;
      return true;
    }
    throw new Error('PANABOT_MEMORY_SAVE_FAILED');
  }

  async listAccountMemories(
    scope: PanabotScope,
    query?: string,
    signal?: AbortSignal,
    fresh = false,
  ): Promise<SharedAccountMemoryItem[]> {
    const trimmedQuery = query?.trim() || undefined;
    if (
      !trimmedQuery &&
      !fresh &&
      this.memoriesCache?.ownerKey === scope.ownerKey &&
      this.memoriesCache.expires > Date.now()
    ) {
      return this.memoriesCache.items;
    }
    const timeout = AbortSignal.timeout(5000);
    const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const settled = await Promise.allSettled(
      ACCOUNT_MEMORY_LAYERS.map(async (layer) => {
        const raw = await this.query(
          scope.ownerKey,
          'userMemories.queryMemories',
          {
            layer,
            order: 'desc',
            page: 1,
            pageSize: 40,
            ...(trimmedQuery ? { q: trimmedQuery } : {}),
          },
          bounded,
        );
        return parseAccountMemoryList(layer, raw);
      }),
    );
    const items: SharedAccountMemoryItem[] = [];
    let fulfilledCount = 0;
    let firstError: unknown;
    for (const entry of settled) {
      if (entry.status === 'fulfilled') {
        fulfilledCount++;
        items.push(...entry.value);
      } else if (firstError === undefined) {
        firstError = entry.reason;
      }
    }
    if (fulfilledCount === 0 && firstError !== undefined) {
      throw firstError;
    }
    const sorted = items.sort((a, b) => b.createdAt - a.createdAt);
    if (!trimmedQuery) {
      this.memoriesCache = {
        expires: Date.now() + 15_000,
        items: sorted,
        ownerKey: scope.ownerKey,
      };
    }
    return sorted;
  }

  async deleteAccountMemory(
    scope: PanabotScope,
    id: string,
    layer: AccountMemoryLayer,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const procedureByLayer: Record<AccountMemoryLayer, string> = {
      activity: 'userMemory.deleteActivity',
      context: 'userMemory.deleteContext',
      experience: 'userMemory.deleteExperience',
      identity: 'userMemory.deleteIdentity',
      preference: 'userMemory.deletePreference',
    };
    const result = await this.query(
      scope.ownerKey,
      procedureByLayer[layer],
      { id },
      signal,
      'POST',
    );
    const deleted =
      result === true || z.object({ success: z.literal(true) }).safeParse(result).success;
    if (deleted && this.memoriesCache?.ownerKey === scope.ownerKey) {
      this.memoriesCache = undefined;
    }
    return deleted;
  }

  async organizations(owner: string, fresh = false, signal?: AbortSignal): Promise<Member[]> {
    if (!fresh && this.members?.ownerKey === owner && this.members.expires > Date.now())
      return this.members.list;
    const value = organizations.safeParse(
      await this.query(owner, 'organization.getMine', undefined, signal),
    );
    if (!value.success) return blocked('PANABOT_UNAVAILABLE');
    const list = value.data
      .filter((o) => o.status === 'active')
      .map((o) => ({ label: o.name, organizationId: o.id, ...(o.slug && { slug: o.slug }) }));
    this.members = { expires: Date.now() + 15_000, list, ownerKey: owner };
    return list;
  }

  invalidate() {
    this.members = undefined;
    this.memoriesCache = undefined;
    this.pendingStatement = undefined;
  }

  async authorize(scope: PanabotScope, fresh = false, signal?: AbortSignal) {
    if ((await this.identity())?.ownerKey !== scope.ownerKey) return blocked('PANABOT_SIGN_IN');
    if (
      scope.organizationId &&
      !(await this.organizations(scope.ownerKey, fresh, signal)).some(
        (o) => o.organizationId === scope.organizationId,
      )
    )
      return blocked('PANABOT_SCOPE_DENIED');
  }

  private async readWallet(scope: PanabotScope, syncLive: boolean, signal?: AbortSignal) {
    const wallet = billing.safeParse(
      await this.query(scope.ownerKey, 'aicoBilling.getMyBillingSources', { syncLive }, signal),
    );
    if (!wallet.success) return blocked('PANABOT_UNAVAILABLE');
    return wallet.data;
  }

  async walletBalances(scope: PanabotScope, syncLive: boolean): Promise<PanabotWalletBalance[]> {
    const { sources } = await this.readWallet(scope, syncLive);
    return sources.flatMap((source) => {
      if (source.source !== 'personal' && source.source !== 'organization') return [];
      const organizationId = source.source === 'personal' ? null : source.organizationId;
      if (
        organizationId === undefined ||
        source.remainingPi === undefined ||
        (scope.organizationId !== null && organizationId !== scope.organizationId)
      )
        return [];
      return [
        { organizationId, remainingPi: source.remainingPi, stale: source.usageKnown === false },
      ];
    });
  }

  billingUsage(ownerKey: string): Promise<BillingUsageStatement> {
    if (this.pendingStatement?.ownerKey === ownerKey) return this.pendingStatement.request;
    const request: Promise<BillingUsageStatement> = this.query(
      ownerKey,
      'aicoBilling.getMyUsage',
      { limit: billingHistoryLimit },
      AbortSignal.timeout(4_500),
    )
      .then(readBillingUsageStatement)
      .finally(() => {
        if (this.pendingStatement?.request === request) this.pendingStatement = undefined;
      });
    this.pendingStatement = { ownerKey, request };
    return request;
  }

  async models(scope: PanabotScope, signal?: AbortSignal): Promise<PanabotModel[]> {
    const catalog = z
      .array(
        z.object({
          contextWindowTokens: z.number().nullish(),
          description: z.string().nullish(),
          displayName: z.string().nullish(),
          enabled: z.boolean().nullish(),
          id: z.string(),
          pricing: modelPricing,
          settings: z.object({ extendParams: z.array(z.string()).nullish() }).nullish(),
          type: z.string().nullish(),
          visible: z.boolean().optional(),
        }),
      )
      .safeParse(
        await this.query(
          scope.ownerKey,
          'aiModel.getAiProviderModelList',
          { id: DEFAULT_PROVIDER },
          signal,
        ),
      );
    if (!catalog.success) return blocked('PANABOT_UNAVAILABLE');
    let allowed: Set<string> | undefined;
    if (scope.organizationId) {
      const grants = z
        .object({ modelIds: z.array(z.string()) })
        .safeParse(
          await this.query(
            scope.ownerKey,
            'organization.getMyAllowedModels',
            { organizationId: scope.organizationId },
            signal,
          ),
        );
      if (!grants.success) return blocked('PANABOT_SCOPE_DENIED');
      allowed = new Set(grants.data.modelIds);
    }
    return (
      catalog.data
        .filter(
          (row) =>
            (!row.type || row.type === 'chat') &&
            row.enabled !== false &&
            isAiModelVisible(row) &&
            !isFreeAiModel(row) &&
            // Auto is a product route usable with any wallet, per the managed chat policy.
            (row.id === MANAGED_AUTO_MODEL_ID ||
              (!isManagedAutoModelId(row.id) && (!allowed || allowed.has(row.id)))),
        )
        // The first available catalog entry is the default for new agents.
        .toSorted(
          (a, b) => Number(b.id === MANAGED_AUTO_MODEL_ID) - Number(a.id === MANAGED_AUTO_MODEL_ID),
        )
        .map((row) => {
          const auto = row.id === MANAGED_AUTO_MODEL_ID;
          const input = row.pricing?.units.find((unit) => unit?.name === 'textInput')?.rate;
          const output = row.pricing?.units.find((unit) => unit?.name === 'textOutput')?.rate;
          return {
            ...(row.contextWindowTokens &&
              row.contextWindowTokens > 0 && {
                contextWindowTokens: row.contextWindowTokens,
              }),
            description: row.description?.trim().replaceAll(/\s+/g, ' '),
            id: row.id,
            label: auto ? OPENROUTER_AUTO_DISPLAY_NAME : row.displayName?.trim() || row.id,
            ...(row.pricing &&
              (input !== undefined || output !== undefined) && {
                pricing: { currency: row.pricing.currency, input, output },
              }),
            provider: modelProvider(row.id),
            // The managed Auto route accepts reasoning_effort even on older catalog rows.
            ...((auto || row.settings?.reasoningEffort?.levels?.length) && {
              reasoningEfforts:
                row.settings?.reasoningEffort?.levels ?? (['low', 'medium', 'high'] as const),
            }),
          };
        })
    );
  }

  async complete(
    scope: PanabotScope,
    model: string,
    messages: ModelMessage[],
    signal: AbortSignal,
    {
      accountMemory,
      beforeSend,
      maxOutputTokens,
      onText,
      reasoningEffort,
      tools = [],
    }: ModelRequest,
  ): Promise<ModelTurn> {
    await this.authorize(scope, true, signal);
    const modelId = isManagedAutoModelId(model) ? MANAGED_AUTO_MODEL_ID : model;
    // Confirm a blocked held balance with a live read before refusing the selected payer.
    let wallet = await this.readWallet(scope, false, signal);
    const heldReason = walletBlockReason(wallet, scope);
    if (heldReason) {
      wallet = await this.readWallet(scope, true, signal);
      const liveReason = walletBlockReason(wallet, scope);
      if (liveReason) return blocked(liveReason);
    }
    const selectedModel = (await this.models(scope, signal)).find((item) => item.id === modelId);
    if (!selectedModel) return blocked('PANABOT_MODEL_DENIED');
    const memory = await accountMemory?.();
    const memoryPrompt = memory?.prompt;
    const list = memory?.extract ? [...tools, saveAccountMemoryTool] : tools;
    const firstUser = memoryPrompt ? messages.findIndex(({ role }) => role === 'user') : -1;
    const prepared =
      firstUser < 0
        ? messages
        : messages.map((message, index) =>
            index === firstUser
              ? { ...message, content: memoryPrompt + '\n\n' + message.content }
              : message,
          );
    const { server, token } = await this.credential(scope.ownerKey);
    const payer = scope.organizationId
      ? { organizationId: scope.organizationId, source: 'organization' }
      : { source: 'personal' };
    signal.throwIfAborted();
    beforeSend();
    const requestBody = JSON.stringify({
      aicoBilling: payer,
      ...(maxOutputTokens !== undefined && { max_tokens: maxOutputTokens }),
      messages: prepared.map(({ desktopImage, mediaParts, ...message }) => {
        const parts: Array<Record<string, unknown>> = [];
        if (desktopImage || mediaParts?.length) {
          parts.push({ text: message.content, type: 'text' });
          if (desktopImage) {
            parts.push({ image_url: { url: desktopImage }, type: 'image_url' });
          }
          for (const part of mediaParts ?? []) {
            parts.push({ image_url: { url: part.dataUrl }, type: 'image_url' });
          }
          return { ...message, content: parts };
        }
        return message;
      }),
      model: selectedModel.id,
      ...(reasoningEffort &&
        selectedModel.reasoningEfforts?.includes(reasoningEffort) && {
          reasoning_effort: reasoningEffort,
        }),
      stream: true,
      ...(list.length && { tools: list }),
    });
    for (let attempt = 0; attempt <= 1; attempt++) {
      try {
        const response = await this.fetcher(server + '/webapi/chat/aico', {
          body: requestBody,
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json', 'Oidc-Auth': token },
          method: 'POST',
          redirect: 'error',
          signal,
        });
        if ([401, 403].includes(response.status)) return blocked('PANABOT_SCOPE_DENIED');
        if (response.status === 402) return blocked('PANABOT_BILLING');
        if (response.status === 429) return blocked('PANABOT_RATE_LIMIT');
        if (response.status === 400 || response.status === 404) {
          const detail = await readHttpErrorDetail(response);
          throw new PanabotRunError('failed', 'PANABOT_MODEL_DENIED', detail);
        }
        if (TRANSIENT_HTTP_STATUSES.has(response.status)) {
          const detail = await readHttpErrorDetail(response);
          if (attempt === 0 && !signal.aborted) {
            await sleepWithAbort(600, signal);
            continue;
          }
          throw new PanabotRunError('failed', 'PANABOT_UNAVAILABLE', detail);
        }
        if (
          !response.ok ||
          !response.body ||
          !response.headers.get('content-type')?.includes('text/event-stream')
        ) {
          const detail = await readHttpErrorDetail(response);
          return uncertain(detail);
        }
        const result = await readModelTurn(
          response.body,
          signal,
          onText,
          list.map(({ function: { name } }) => name),
        );
        return {
          ...result,
          walletCharge: walletCharge(findWalletSource(wallet, scope), result.usage?.costUsd),
        };
      } catch (error) {
        if (error instanceof PanabotRunError) throw error;
        const code = errorCodeOf(error);
        if (attempt === 0 && !signal.aborted && code && PRE_CONNECT_ERROR_CODES.has(code)) {
          await sleepWithAbort(600, signal);
          continue;
        }
        return uncertain(
          sanitizeErrorDetail(
            error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          ),
        );
      }
    }
    return uncertain();
  }
}

export async function readModelTurn(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onText?: (text: string) => void,
  offeredTools: readonly string[] = [],
): Promise<ModelTurn> {
  const reader = body.getReader();
  let output = '';
  let length = 0;
  let stop: string | undefined;
  let finalUsage = false;
  let calls: ToolCalls = [];
  let resolvedModelId: string | undefined;
  let totalTokens: number | undefined;
  let usage: PanabotModelReceipt['usage'];
  const result = () => {
    const parsedText = readAssistantText(output);
    const effectiveCalls =
      calls.length > 0
        ? calls
        : parsedText.hasRawToolCall
          ? extractRawToolCalls(output, offeredTools)
          : [];
    return {
      calls: effectiveCalls,
      ...(stop && { finishReason: stop.toLowerCase() }),
      ...(resolvedModelId && { resolvedModelId }),
      hasRawToolCall: parsedText.hasRawToolCall && effectiveCalls.length === 0,
      text: parsedText.text,
      totalTokens,
      ...(usage && { usage }),
    };
  };
  const lines = getLines(
    getMessages(
      () => {},
      ({ data, event }) => {
        if (!data) return;
        if (event === 'error') {
          let detail = 'stream_error';
          try {
            const err = JSON.parse(data) as {
              body?: { message?: unknown };
              error?: { message?: unknown };
              message?: unknown;
              type?: unknown;
            };
            const msg =
              (typeof err.body?.message === 'string' && err.body.message) ||
              (typeof err.error?.message === 'string' && err.error.message) ||
              (typeof err.message === 'string' && err.message) ||
              (typeof err.type === 'string' && err.type) ||
              '';
            const clean = sanitizeErrorDetail(msg);
            if (clean) detail = `stream_error: ${clean}`.slice(0, 200);
          } catch {
            const clean = sanitizeErrorDetail(data);
            if (clean) detail = `stream_error: ${clean}`.slice(0, 200);
          }
          return uncertain(detail);
        }
        if (
          [
            'base64_image',
            'content_part',
            'reasoning',
            'reasoning_part',
            'text',
            'tool_calls',
          ].includes(event)
        )
          finalUsage = false;
        if (
          !['text', 'content_part', 'resolved_model', 'stop', 'tool_calls', 'usage'].includes(event)
        )
          return;
        if (data.trim() === '[DONE]') return;
        const value = JSON.parse(data);
        if (event === 'resolved_model' && typeof value === 'string' && /^\S{1,256}$/u.test(value))
          resolvedModelId ??= value;
        if (event === 'usage') {
          const count = (amount: unknown) =>
            typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0
              ? amount
              : undefined;
          const input = count(value?.totalInputTokens);
          const output = count(value?.totalOutputTokens) ?? count(value?.outputTextTokens);
          const cost = value?.cost;
          const cachedInput = count(value?.inputCachedTokens);
          const uncachedInput =
            count(value?.inputCacheMissTokens) ??
            (input !== undefined && cachedInput !== undefined && input >= cachedInput
              ? input - cachedInput
              : undefined);
          const counts = {
            cacheCreation: count(value?.inputWriteCacheTokens),
            cachedInput,
            costUsd:
              typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : undefined,
            output,
            uncachedInput,
          };
          const total =
            count(value?.totalTokens) ??
            (input !== undefined && output !== undefined ? count(input + output) : undefined);
          totalTokens = total ?? totalTokens;
          finalUsage = output !== undefined && output > 0 && total !== undefined && total >= output;
          for (const field of Object.keys(counts) as (keyof typeof counts)[]) {
            const amount = counts[field];
            if (amount !== undefined) (usage ??= {})[field] = amount;
          }
        }
        if (event === 'tool_calls') {
          if (
            !Array.isArray(value) ||
            value.length > 32 ||
            value.some((c) => !Number.isInteger(c.index) || c.index < 0 || c.index > 31)
          )
            return uncertain();
          calls = parseToolCalls(calls, value);
          if (calls.length > 32) return uncertain();
        }
        if (event === 'stop') stop = typeof value === 'string' ? value : '';
        if (event === 'text' && typeof value === 'string') output += value;
        if (
          event === 'content_part' &&
          value?.partType === 'text' &&
          typeof value.content === 'string'
        )
          output += value.content;
      },
    ),
  );
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  const chunkIdleTimeoutMs = 90_000;
  try {
    while (true) {
      signal.throwIfAborted();
      let idleTimer: NodeJS.Timeout | undefined;
      const idleAbort = new Promise<never>((_resolve, reject) => {
        idleTimer = setTimeout(() => {
          void reader.cancel().catch(() => {});
          reject(
            new PanabotRunError(
              'needs_review',
              'PANABOT_STREAM_TIMEOUT',
              'no_stream_chunk_for_90s',
            ),
          );
        }, chunkIdleTimeoutMs);
        idleTimer.unref?.();
      });
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await Promise.race([reader.read(), idleAbort]);
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
      }
      const { done, value } = readResult;
      if (done) break;
      length += value.byteLength;
      if (length > 2_000_000) return uncertain('stream_exceeded_2mb');
      const previousLength = output.length;
      lines(value);
      if (!calls.length && output.length !== previousLength && onText)
        onText(readAssistantText(output.slice(0, 16_000), true).text);
    }
    signal.throwIfAborted();
    const reason = stop?.toLowerCase();
    if (calls.length) {
      if (
        reason !== undefined &&
        [
          'tool_calls',
          'tool_use',
          'function_call',
          'stop',
          'stop_sequence',
          'message_stop',
          'end_turn',
          'finished',
          'completed',
        ].includes(reason)
      )
        return result();
      // A gateway can put usage in the tool turn's terminal frame as well.
      // Only return complete calls to tools that this request offered.
      if (
        reason === undefined &&
        finalUsage &&
        calls.every(({ id, function: call }) => {
          if (!id || !offeredTools.includes(call.name)) return false;
          try {
            const args: unknown = JSON.parse(call.arguments);
            return args !== null && typeof args === 'object' && !Array.isArray(args);
          } catch {
            return false;
          }
        })
      )
        return result();
      return uncertain(reason ? `unexpected_tool_stop:${reason}` : 'incomplete_tool_stream');
    }
    // The managed gateway can emit just usage from a provider's terminal
    // chunk. Require metered output and clean EOF after the last content event.
    const completed =
      reason === undefined
        ? finalUsage
        : [
            'stop',
            'stop_sequence',
            'finished',
            'completed',
            'message_stop',
            'end_turn',
            'length',
            'max_tokens',
            'max_output_tokens',
            'model_length',
            'eos',
          ].includes(reason);
    if (!output.trim() || !completed) {
      return uncertain(
        !output.trim()
          ? 'empty_model_output'
          : reason
            ? `unexpected_stop:${reason}`
            : 'stream_ended_without_stop',
      );
    }
    return result();
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
