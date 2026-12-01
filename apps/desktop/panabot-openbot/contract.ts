import type {
  PanabotCommand,
  PanabotModel,
  PanabotSnapshot,
} from '../src/common/panabot/contracts';

export const OPENBOT_ORIGIN = 'app://panabot';
export const PANACHAT_ORIGIN = 'app://renderer';

export type WorkspacePanel =
  'browser' | 'device' | 'groups' | 'integrations' | 'routines' | 'skills' | 'tools';

export interface WorkspaceWallet {
  balance?: { amount: string; stale: boolean; updating?: boolean };
  label: string;
  organizationId: string | null;
}

export interface EmbeddedWorkspace {
  auxiliaryOpen: boolean;
  canOpenWallet: boolean;
  dark: boolean;
  locale: string;
  models: PanabotModel[];
  modelsLoading: boolean;
  organizationReasonLabels: Record<string, string>;
  reasonLabels: Record<string, string>;
  snapshot: PanabotSnapshot;
  wallet: WorkspaceWallet;
  walletBalancesLoading: boolean;
  wallets: WorkspaceWallet[];
  workspace: string;
}

export type WorkspaceAction =
  | { type: 'attach' }
  | { type: 'dictate' }
  | { command: PanabotCommand; type: 'command' }
  | { before?: string; botId: string; threadId: string | null; type: 'history' }
  | { id: string; type: 'openArtifact' }
  | { id: string; kind: 'attachment' | 'report'; type: 'previewFile' }
  | { id: string; kind: 'attachment' | 'report'; type: 'saveFileCopy' }
  | { type: 'openExternal'; url: string }
  | { panel: WorkspacePanel; type: 'openPanel' }
  | { type: 'refreshWalletBalances' }
  | { organizationId: string | null; type: 'selectWallet' }
  | { type: 'openWallet' };

export type WorkspaceRequest = { action: WorkspaceAction; id: number; type: 'request' };

export type WorkspaceMessage =
  | { state: EmbeddedWorkspace; type: 'state' }
  | { progress: { id: string; text: string } | null; type: 'progress' }
  | { id: number; result: unknown; type: 'response' }
  | { error: string; id: number; type: 'response' };
