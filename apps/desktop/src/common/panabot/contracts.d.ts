import type { PanabotPortrait } from './portrait';

// Values cross the Electron bridge as structured-clone data. Keep this module free of runtime imports.
export type { PanabotPortrait } from './portrait';
export interface PanabotScope {
  organizationId: string | null;
  ownerKey: string;
}

export interface PanabotWalletBalance {
  organizationId: string | null;
  remainingPi: string;
  stale: boolean;
}

export interface PanabotWalletCharge {
  beforePi: number;
  estimatedRemainingPi?: number;
}

export interface PanabotBootstrap {
  consent: boolean;
  membershipUnavailable?: boolean;
  ownerKey: string | null;
  scopes: { label: string; organizationId: string | null; slug?: string }[];
  version: 1;
}

export interface PanabotBot {
  archived: boolean;
  fallbackModel?: string | null;
  id: string;
  instructions: string;
  model: string;
  name: string;
  portrait?: PanabotPortrait;
  reasoningEffort?: PanabotReasoningEffort;
  revision: number;
}

export type PanabotReasoningEffort = 'low' | 'medium' | 'high';

export interface PanabotModelPricing {
  currency: 'CNY' | 'USD';
  input?: number;
  output?: number;
}

export interface PanabotModel {
  contextWindowTokens?: number;
  description?: string;
  id: string;
  label: string;
  pricing?: PanabotModelPricing;
  provider: string;
  reasoningEfforts?: readonly PanabotReasoningEffort[];
}

export interface PanabotThread {
  botId: string;
  createdAt: number;
  id: string;
  name: string;
  revision: number;
}

export interface PanabotGroup {
  botIds: string[];
  id: string;
  name: string;
  revision: number;
}

export interface PanabotSkill {
  botIds: string[];
  content: string;
  id: string;
  name: string;
  revision: number;
}

export type ContactStage = 'lead' | 'customer' | 'former';
export interface PanabotContact {
  company: string;
  email: string;
  id: string;
  name: string;
  notes: string;
  phone: string;
  revision: number;
  stage: ContactStage;
}

export type PanabotScheduleRule =
  | { kind: 'daily'; time: string; timezone: string }
  | { daysOfWeek: number[]; kind: 'weekly'; time: string; timezone: string }
  | { dayOfMonth: number; kind: 'monthly'; time: string; timezone: string }
  | { everyMinutes: number; kind: 'interval' }
  | { expression: string; kind: 'cron'; timezone: string };

export interface PanabotWorkflowGraphNode {
  botId?: string;
  branch?: {
    falseNext?: string[];
    operator: 'equals' | 'includes' | 'not_includes';
    sourceNodeId: string;
    trueNext?: string[];
    value: string;
  };
  deliver?: {
    destination: 'artifact' | 'dashboard' | 'email' | 'slack' | 'telegram' | 'webhook';
    target?: string;
  };
  id: string;
  instruction?: string;
  kind: 'agent' | 'branch' | 'deliver' | 'human_approval' | 'parallel';
  label: string;
  next?: string[];
}

export interface PanabotWorkflowGraph {
  entryNodeId: string;
  id: string;
  name: string;
  nodes: PanabotWorkflowGraphNode[];
}

export interface PanabotWorkflow {
  graph?: PanabotWorkflowGraph;
  id: string;
  name: string;
  revision: number;
  steps: { botId: string; ifPreviousIncludes?: string; instruction: string }[];
}

export interface PanabotRoutine {
  botId: string;
  computerGrant?: { botRevision: number; grantedAt: number };
  enabled: boolean;
  id: string;
  name: string;
  nextAt: number;
  prompt: string;
  revision: number;
  scheduleRule?: PanabotScheduleRule;
  time: string;
  timezone: string;
}

export interface PanabotDroppedFile {
  bytes: Uint8Array;
  name: string;
}

export interface PanabotAttachment {
  createdAt: number;
  folder?: string;
  id: string;
  name: string;
  size: number;
}

export interface PanabotArtifact extends PanabotAttachment {
  namedFile?: true;
  runId: string;
}

export type PanabotRunStatus =
  | 'blocked'
  | 'cancelled'
  | 'failed'
  | 'needs_review'
  | 'paused'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'waiting_user';

export interface PanabotModelReceipt {
  dispatchedAt: number;
  id: string;
  model: string;
  organizationId: string | null;
  resolvedModelId?: string;
  status: 'sent' | 'completed' | 'declined' | 'uncertain';
  totalTokens?: number;
  usage?: {
    cacheCreation?: number;
    cachedInput?: number;
    costUsd?: number;
    output?: number;
    uncachedInput?: number;
  };
  walletCharge?: PanabotWalletCharge;
}

export interface PanabotUsageRange {
  agentId?: string;
  endDate: string;
  startDate: string;
  timeZone: string;
}

export interface PanabotUsageTotals {
  assistantMessages: number;
  cacheCreation: number | null;
  cachedInput: number | null;
  estimatedCostUsd: number | null;
  incompleteRecords: number;
  missingUsageTurns: number;
  output: number | null;
  processedTokens: number;
  sessions: number;
  turns: number;
  uncachedInput: number | null;
  unpricedRecords: number;
  userMessages: number;
}

export interface PanabotUsageReport extends PanabotUsageRange {
  agents: (PanabotUsageTotals & { agentId: string; share: number })[];
  collectionStartedAt: string;
  daily: (PanabotUsageTotals & { date: string })[];
  models: (PanabotUsageTotals & { model: string; provider: string; share: number })[];
  providerDaily: (Pick<
    PanabotUsageTotals,
    'cachedInput' | 'estimatedCostUsd' | 'processedTokens'
  > & { date: string; provider: string })[];
  totals: PanabotUsageTotals;
  updatedAt: string | null;
}

export interface PanabotRun {
  attachmentIds: string[];
  botId: string;
  createdAt: number;
  errorDetail?: string;
  groupId?: string | null;
  id: string;
  instructions: string;
  memorySaved?: true;
  model: string;
  origin?: 'chat';
  parentId?: string | null;
  prompt: string;
  questions?: { answer: string | null; prompt: string }[];
  reason: string | null;
  reasoningEffort?: PanabotReasoningEffort;
  requests?: PanabotModelReceipt[];
  result: string;
  routine?: { id: string; revision: number };
  status: PanabotRunStatus;
  threadId?: string;
  updatedAt: number;
  walletOrganizationId?: string;
  workflow?: {
    executionId: string;
    id: string;
    ifPreviousIncludes?: string;
    name: string;
    step: number;
  };
}

export interface PanabotEvent {
  createdAt: number;
  entityId: string;
  relatedEntityId?: string;
  sequence: number;
  type: string;
}

export interface PanabotSnapshot {
  artifacts: PanabotArtifact[];
  attachments: PanabotAttachment[];
  bots: PanabotBot[];
  contacts: PanabotContact[];
  groups: PanabotGroup[];
  hasOlderRuns?: boolean;
  routines: PanabotRoutine[];
  runs: PanabotRun[];
  sequence: number;
  skills: PanabotSkill[];
  threads: PanabotThread[];
  workflows: PanabotWorkflow[];
}

interface PanabotEdit {
  expectedRevision?: number;
  id?: string;
}

export type PanabotCommand = { commandId: string } & (
  | (PanabotEdit & {
      fallbackModel?: string | null;
      instructions: string;
      model: string;
      name: string;
      portrait?: PanabotPortrait | null;
      reasoningEffort?: PanabotReasoningEffort;
      type: 'saveBot';
    })
  | { archived: boolean; expectedRevision: number; id: string; type: 'archiveBot' }
  | (PanabotEdit & { botId: string; name: string; type: 'saveThread' })
  | {
      attachmentIds?: string[];
      botId: string;
      groupId?: string;
      prompt: string;
      threadId?: string;
      type: 'startRun';
      walletOrganizationId?: string;
    }
  | { id: string; type: 'cancelRun' }
  | { executionId: string; type: 'cancelWorkflow' }
  | { answer: string; id: string; type: 'answerRun' }
  | {
      expectedStatus: 'blocked' | 'failed' | 'needs_review' | 'paused';
      id: string;
      reviewConfirmed?: true;
      type: 'retryRun';
    }
  | (PanabotEdit & { botIds: string[]; name: string; type: 'saveGroup' })
  | (PanabotEdit & { botIds: string[]; content: string; name: string; type: 'saveSkill' })
  | (PanabotEdit & Omit<PanabotContact, 'id' | 'revision'> & { type: 'saveContact' })
  | (PanabotEdit & Pick<PanabotWorkflow, 'graph' | 'name' | 'steps'> & { type: 'saveWorkflow' })
  | {
      contactId?: string;
      expectedRevision: number;
      id: string;
      prompt: string;
      type: 'startWorkflow';
    }
  | (PanabotEdit & {
      botId: string;
      enabled: boolean;
      name: string;
      prompt: string;
      scheduleRule?: PanabotScheduleRule;
      time: string;
      timezone: string;
      type: 'saveRoutine';
    })
);

export interface PanabotParityState {
  channelMessages?: Array<{
    content: string;
    createdAt: number;
    groupId: string;
    id: string;
    senderId: string;
    senderKind: 'agent' | 'user';
    senderName: string;
  }>;
  computerActive: boolean;
  computerSupported: boolean;
  crmRecords: Array<{
    amount?: number;
    contactId: string;
    currency?: string;
    id: string;
    kind: 'metadata' | 'payment_plan' | 'proposal';
    payload: Record<string, unknown>;
    status: string;
    updatedAt: number;
  }>;
  dashboardCards: Array<{
    botId?: string;
    data: Record<string, unknown>;
    id: string;
    kind: 'chart' | 'html' | 'kpi' | 'markdown' | 'table';
    title: string;
    updatedAt: number;
  }>;
  dataTables: Array<{ count: number; tableName: string }>;
  emailAccounts: Array<{
    address: string;
    id: string;
    imapHost: string;
    label: string;
    smtpHost: string;
    updatedAt: number;
  }>;
  emailRules: Array<{
    accountId: string;
    action: Record<string, unknown>;
    condition: Record<string, unknown>;
    enabled: boolean;
    id: string;
    name: string;
    updatedAt: number;
  }>;
  eventWaits: Array<{
    botId: string;
    createdAt: number;
    description: string;
    id: string;
    matchPattern: string;
    provider: string;
    runId: string;
    status: string;
  }>;
  htmlVisuals: Array<{
    createdAt: number;
    height?: number;
    html: string;
    id: string;
    runId: string;
    title: string;
  }>;
  liveVoiceState: 'idle' | 'listening' | 'speaking' | 'thinking';
  localApi: {
    running: boolean;
    token?: string;
    url?: string;
  };
  mcpServers: Array<{
    args?: string[];
    command?: string;
    enabled: boolean;
    id: string;
    name: string;
    transport: 'http' | 'stdio';
    updatedAt: number;
    url?: string;
  }>;
  memories?: Array<{
    content: string;
    createdAt: number;
    id: string;
    layer?: 'activity' | 'context' | 'experience' | 'identity' | 'preference';
    scopeId: string;
    scopeKind: 'account' | 'agent' | 'channel' | 'group';
    source?: 'local' | 'panachat';
    tags: string[];
    title?: string;
  }>;
  memorySync?: {
    accountEnabled: boolean;
    mode: 'organization_local' | 'unified_shared';
    synced: boolean;
  };
  permissionLevel: 'full_control' | 'none' | 'read_and_workspace';
  remoteHost: {
    addresses: string[];
    code: string;
  } | null;
  sites: Array<{
    id: string;
    previewUrl?: string;
    publicUrl?: string;
    slug: string;
    sourceDir: string;
    status: 'draft' | 'published';
    title: string;
    updatedAt: number;
  }>;
  vaultAvailable?: boolean;
  vaultSecrets?: string[];
}

export type PanabotParityAction =
  | {
      botId?: string;
      level: 'full_control' | 'none' | 'read_and_workspace';
      type: 'setPermission';
    }
  | { type: 'killAll' }
  | { type: 'diagnoseComputer' }
  | { address?: string; type: 'hostRemote' }
  | { type: 'stopRemote' }
  | { botId: string; code: string; type: 'connectRemote' }
  | { botId: string; question: string; threadId?: string | null; type: 'askSideQuestion' }
  | { id: string; type: 'deleteDashboardCard' }
  | { id: string; type: 'deleteHtmlVisual' }
  | { tableName: string; type: 'queryDataTable' }
  | {
      args?: string[];
      command?: string;
      enabled?: boolean;
      id?: string;
      name: string;
      transport: 'http' | 'stdio';
      type: 'upsertMcpServer';
      url?: string;
    }
  | { id: string; type: 'removeMcpServer' }
  | { id: string; type: 'listMcpTools' }
  | { botId?: string; type: 'importSkillDir' }
  | { botId: string; type: 'exportAgentBundle' }
  | { type: 'importAgentBundle' }
  | { type: 'exportDiagnostics' }
  | { type: 'exportScheduleIcs' }
  | {
      address: string;
      imapHost: string;
      imapPort?: number;
      label: string;
      password?: string;
      passwordRef?: string;
      smtpHost: string;
      smtpPort?: number;
      tls?: boolean;
      type: 'addEmailAccount';
      username: string;
    }
  | { id: string; type: 'removeEmailAccount' }
  | {
      accountId: string;
      actionType: 'auto_label' | 'forward_to_agent' | 'notify';
      fromIncludes?: string;
      name: string;
      subjectIncludes?: string;
      target?: string;
      type: 'addEmailRule';
    }
  | { id: string; type: 'removeEmailRule' }
  | { slug: string; type: 'previewSite' }
  | { publicUrl?: string; slug: string; type: 'publishSite' }
  | { slug: string; type: 'deleteSite' }
  | { type: 'stopSitePreviews' }
  | { type: 'startLocalApi' }
  | { type: 'stopLocalApi' }
  | { id: string; type: 'closeEventWait' }
  | {
      amount?: number;
      contactId: string;
      currency?: string;
      kind: 'metadata' | 'payment_plan' | 'proposal';
      notes?: string;
      status?: string;
      title?: string;
      type: 'upsertCrmRecord';
    }
  | { approved: boolean; id: string; type: 'decideCrmProposal' }
  | { type: 'importNordPassCsv' }
  | { name: string; type: 'saveVaultSecret'; value: string }
  | { name: string; type: 'deleteVaultSecret' }
  | {
      id: string;
      layer?: 'activity' | 'context' | 'experience' | 'identity' | 'preference';
      source?: 'local' | 'panachat';
      type: 'deleteMemory';
    }
  | { content: string; kind?: 'context' | 'preference'; type: 'saveMemory' }
  | { slug: string; type: 'openSitePreview' }
  | { type: 'openWhatsApp' }
  | { contactId?: string; prompt: string; type: 'runWorkflowGraph'; workflowId: string }
  | { type: 'pollEmailRules' }
  | { state: 'idle' | 'listening'; type: 'setLiveVoice' };

export interface PanabotBridge {
  attachFile: (params: {
    dropped?: PanabotDroppedFile;
    scope: PanabotScope;
  }) => Promise<PanabotAttachment | null>;
  bootstrap: () => Promise<PanabotBootstrap>;
  computerStatus: (params: { scope: PanabotScope }) => Promise<{
    botId: string | null;
    permissionLevel?: 'none' | 'read_and_workspace' | 'full_control';
    remote?: boolean;
    supported: boolean;
  }>;
  configureAccountMemory: (params: {
    autoExtract?: boolean;
    enabled: boolean;
    ownerKey: string;
  }) => Promise<void>;
  connectRemoteComputer?: (params: {
    botId: string;
    code: string;
    scope: PanabotScope;
  }) => Promise<boolean>;
  diagnoseComputer?: () => Promise<{
    details: string;
    displayServer: 'wayland' | 'wayland-xwayland' | 'windows' | 'x11' | 'unsupported';
    ok: boolean;
    supported: boolean;
  }>;
  events: (params: { afterSequence: number; scope: PanabotScope }) => Promise<PanabotEvent[]>;
  history: (params: {
    before?: string;
    botId: string;
    scope: PanabotScope;
    threadId?: string | null;
  }) => Promise<{ more: boolean; runs: PanabotRun[] }>;
  hostRemoteComputer?: (params: {
    address?: string;
    scope: PanabotScope;
  }) => Promise<{ addresses: string[]; code: string }>;
  models: (params: {
    scope: PanabotScope;
    walletOrganizationId?: string;
  }) => Promise<PanabotModel[]>;
  openArtifact: (params: { id: string; scope: PanabotScope }) => Promise<void>;
  parityAction?: (params: {
    action: PanabotParityAction;
    botId?: string;
    scope: PanabotScope;
  }) => Promise<unknown>;
  parityState?: (params: {
    botId?: string;
    freshMemories?: boolean;
    includeMemories?: boolean;
    scope: PanabotScope;
  }) => Promise<PanabotParityState>;
  previewFile: (params: {
    id: string;
    kind: 'attachment' | 'report';
    scope: PanabotScope;
  }) => Promise<{ dataUrl?: string; mimeType?: string; text: string; truncated: boolean }>;
  progress: (params: {
    botId?: string;
    scope: PanabotScope;
  }) => Promise<{ activeTool?: string; id: string; text: string } | null>;
  remember: (params: { scope: PanabotScope; text: string }) => Promise<boolean>;
  send: (params: { command: PanabotCommand; scope: PanabotScope }) => Promise<PanabotSnapshot>;
  setComputerPermissionLevel?: (params: {
    level: 'none' | 'read_and_workspace' | 'full_control';
    scope: PanabotScope;
  }) => Promise<'none' | 'read_and_workspace' | 'full_control'>;
  setConsent: (params: { enabled: boolean }) => Promise<boolean>;
  setRoutineComputer: (params: {
    enabled: boolean;
    revision: number;
    routineId: string;
    scope: PanabotScope;
  }) => Promise<boolean>;
  snapshot: (params: { scope: PanabotScope }) => Promise<PanabotSnapshot>;
  startComputer: (params: { scope: PanabotScope; botId: string }) => Promise<boolean>;
  stopComputer: (params: { scope: PanabotScope; sessionOnly?: boolean }) => Promise<void>;
  stopRemoteComputer?: () => Promise<void>;
  usage: (params: { range: PanabotUsageRange; scope: PanabotScope }) => Promise<PanabotUsageReport>;
  walletBalances: (params: {
    scope: PanabotScope;
    syncLive: boolean;
  }) => Promise<PanabotWalletBalance[]>;
}
