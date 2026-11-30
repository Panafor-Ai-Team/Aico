import type {
  PanabotCommand,
  PanabotModel,
  PanabotSnapshot,
} from '../src/common/panabot/contracts';

export const OPENBOT_ORIGIN = 'app://panabot';
export const PANACHAT_ORIGIN = 'app://renderer';

export type WorkspacePanel =
  'browser' | 'device' | 'groups' | 'integrations' | 'routines' | 'skills' | 'tools';

export interface EmbeddedWorkspace {
  auxiliaryOpen: boolean;
  canOpenWallet: boolean;
  dark: boolean;
  focused: boolean;
  locale: string;
  models: PanabotModel[];
  modelsLoading: boolean;
  reasonLabels: Record<string, string>;
  snapshot: PanabotSnapshot;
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
  | { type: 'openWallet' };

export type WorkspaceRequest = { action: WorkspaceAction; id: number; type: 'request' };

export type WorkspaceMessage =
  | { state: EmbeddedWorkspace; type: 'state' }
  | { progress: { id: string; text: string } | null; type: 'progress' }
  | { id: number; result: unknown; type: 'response' }
  | { error: string; id: number; type: 'response' };
