import type { PanabotScope } from './contracts';

export type ConnectorId =
  | 'bitwarden'
  | 'discord'
  | 'github'
  | 'onepassword'
  | 'protonpass'
  | 'slack'
  | 'telegram'
  | 'whatsapp';
export type ActiveConnector = Exclude<ConnectorId, 'whatsapp'>;

export interface CatalogApp {
  authentication: string[];
  category: string;
  destination: string | null;
  discoverable: boolean;
  fields: string[];
  id: string;
  name: string;
  transport: 'http' | 'stdio';
}

export interface PublicConnection {
  account: string;
  credential: string;
  provider: ActiveConnector;
  verifiedAt: number;
}

export interface IntegrationsState {
  apps: CatalogApp[];
  connections: PublicConnection[];
  credentials: string[];
  providers: Record<ConnectorId, string>;
  receipts: ActionReceipt[];
  secureStorage: boolean;
}

interface Scoped {
  scope: PanabotScope;
}

export interface SkillImportPreview {
  content: string;
  name: string;
}

export interface PanabotIntegrationsBridge {
  actionTargets: (
    input: Scoped & { provider: ActionProvider; collectionId?: string },
  ) => Promise<ActionTarget[]>;
  cancelAction: (input: Scoped & { id: string }) => Promise<void>;
  catalogRead: (input: Scoped & { id: 'svelte' }) => Promise<string[]>;
  catalogTools: (input: Scoped & { credentials?: string[]; id: string }) => Promise<string[]>;
  clearWhatsApp: (input: Scoped) => Promise<void>;
  connect: (
    input: Scoped & { credential: string; provider: ActiveConnector },
  ) => Promise<PublicConnection>;
  disconnect: (input: Scoped & { provider: ActiveConnector }) => Promise<void>;
  importCredential: (input: Scoped & { name: string }) => Promise<boolean>;
  importSkillMarkdown: (input: Scoped) => Promise<SkillImportPreview | null>;
  listItems: (input: Scoped & { provider: ActiveConnector }) => Promise<string[]>;
  openWhatsApp: (input: Scoped) => Promise<void>;
  removeCredential: (input: Scoped & { name: string }) => Promise<void>;
  sendAction: (input: Scoped & ActionDraft) => Promise<ActionReceipt>;
  state: (input: Scoped) => Promise<IntegrationsState>;
}

export type ActionProvider = 'github' | 'slack' | 'discord' | 'telegram';
export interface ActionTarget {
  collection: boolean;
  id: string;
  label: string;
}
export type ActionStatus = 'sending' | 'succeeded' | 'failed' | 'needs_review';
export interface ActionReceipt {
  createdAt: number;
  id: string;
  provider: ActionProvider;
  reason: string | null;
  status: ActionStatus;
  target: string;
}
export interface ActionDraft {
  body: string;
  id: string;
  provider: ActionProvider;
  targetId: string;
  title: string;
}
