import type {
  PanabotAttachment,
  PanabotCommand,
  PanabotDroppedFile,
  PanabotModel,
  PanabotParityAction,
  PanabotSnapshot,
  PanabotUsageRange,
} from '../src/common/panabot/contracts';

export const OPENBOT_ORIGIN = 'app://panabot';
export const PANACHAT_ORIGIN = 'app://renderer';

export type WorkspacePanel = 'browser' | 'device' | 'groups' | 'routines' | 'skills' | 'tools';

export interface WorkspaceDraft {
  files: PanabotAttachment[];
  text: string;
}

export interface WorkspaceResume {
  agentId?: string;
  drafts: Record<string, WorkspaceDraft>;
  threads: Record<string, string>;
}

export interface WorkspaceWallet {
  balance?: { amount: string; stale: boolean; updating?: boolean };
  label: string;
  organizationId: string | null;
}

export interface EmbeddedWorkspace {
  accountMemoryEnabled: boolean;
  auxiliaryOpen: boolean;
  canOpenWallet: boolean;
  computerControlSupported?: boolean;
  dark: boolean;
  focusWallet: boolean;
  locale: string;
  models: PanabotModel[];
  modelsLoading: boolean;
  organizationReasonLabels: Record<string, string>;
  reasonLabels: Record<string, string>;
  resume?: WorkspaceResume;
  snapshot: PanabotSnapshot;
  wallet: WorkspaceWallet;
  walletBalancesLoading: boolean;
  wallets: WorkspaceWallet[];
  workspace: string;
}

export type WorkspaceAction =
  | { dropped?: PanabotDroppedFile; type: 'attach' }
  | { type: 'backToPanaChat' }
  | { type: 'dictate' }
  | { command: PanabotCommand; type: 'command' }
  | { before?: string; botId: string; threadId: string | null; type: 'history' }
  | { id: string; type: 'openArtifact' }
  | { id: string; kind: 'attachment' | 'report'; type: 'previewFile' }
  | { id: string; kind: 'attachment' | 'report'; type: 'saveFileCopy' }
  | { type: 'openExternal'; url: string }
  | { type: 'openConnections'; resume: WorkspaceResume }
  | { botId?: string; panel: WorkspacePanel; type: 'openPanel' }
  | { action: PanabotParityAction; botId?: string; type: 'parityAction' }
  | { botId?: string; freshMemories?: boolean; includeMemories?: boolean; type: 'parityState' }
  | { type: 'refreshWalletBalances' }
  | { text: string; type: 'remember' }
  | { enabled: boolean; revision: number; routineId: string; type: 'setRoutineComputer' }
  | { range: PanabotUsageRange; type: 'usage' }
  | { organizationId: string | null; resume: WorkspaceResume; type: 'selectWallet' }
  | { type: 'openMemory' }
  | { type: 'openWallet' };

export type WorkspaceRequest = { action: WorkspaceAction; id: number; type: 'request' };

export type WorkspaceMessage =
  | { type: 'activate' }
  | { state: EmbeddedWorkspace; type: 'state' }
  | { progress: { activeTool?: string; id: string; text: string } | null; type: 'progress' }
  | { id: number; result: unknown; type: 'response' }
  | { error: string; id: number; type: 'response' };
