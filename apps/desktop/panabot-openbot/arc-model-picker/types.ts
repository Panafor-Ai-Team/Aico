import type {
  PanabotModelPricing,
  PanabotReasoningEffort,
} from '../../src/common/panabot/contracts';

export type Effort = PanabotReasoningEffort;

export interface PickerSelection {
  model: string;
  reasoningEffort?: Effort;
}

export interface PickerModel {
  blurb: string;
  context?: number;
  description?: string;
  effort?: readonly Effort[];
  id: string;
  mark?: string;
  name: string;
  pricing?: PanabotModelPricing;
  provider: string;
  tag?: string;
}

export interface PickerProvider {
  id: string;
  mark: string;
  name: string;
}

export interface PickerCopy {
  backToModels: string;
  contextWindow: string;
  defaultEffort: string;
  effortChanged: (label: string) => string;
  effortDescriptions: Record<Effort, string>;
  effortLevels: Record<Effort, string>;
  inputRate: string;
  model: string;
  modelChanged: (previous?: string) => string;
  moreModels: string;
  outputRate: string;
  rateNote: string;
  reasoningEffort: string;
  selectedModel: string;
  tokens: string;
  wallet: string;
  walletBalanceLoading: string;
  walletBalanceUnavailable: string;
  walletBalanceUpdating: string;
  walletLastKnown: string;
}
