export type PanayarChatStage = 'empty-optin' | 'fill-in' | 'optin' | 'q1' | 'q2' | 'q3' | 'ready';

export type PanayarEntryPath = 'custom_goal' | 'discovery' | 'starter';

export interface PanayarChoiceButton {
  id: string;
  kind: 'no' | 'yes';
  label: string;
  skipGated?: boolean;
}

export interface PanayarQuickChip {
  id: string;
  label: string;
}

export interface PanayarGuideResult {
  tailoredPrompt: string;
  workExample: string;
}

export interface PanayarChatMessage {
  badge?: string;
  chips?: PanayarQuickChip[];
  choicePair?: PanayarChoiceButton[];
  id: string;
  result?: {
    answers: string[];
    prompt: string;
    workExample: string;
  };
  role: 'assistant' | 'user';
  text: string;
  timeCue?: string;
  wave?: boolean;
}

export interface PanayarDiscoveryAnswer {
  answer: string;
  question: string;
}

export interface VerifiedWorkspaceModel {
  displayName: string;
  id: string;
  providerId: string;
  supportsReasoning: boolean;
  supportsVision: boolean;
}

export type ModelVerificationStatus = 'fallback_verified' | 'unverified' | 'verified';

export interface PanayarGuideError {
  category: 'network' | 'server' | 'timeout' | 'unauthorized';
  retryable: boolean;
}

export interface PanayarDraftSnapshot {
  addedRecIds: string[];
  answers: string[];
  contextFingerprint: string;
  filledSentence: string;
  generatedPrompt: string;
  messages: PanayarChatMessage[];
  stage: PanayarChatStage;
}
