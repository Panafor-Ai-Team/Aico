/**
 * Wire shapes for the org budget sweep, shared by the org-manager panel and the
 * control plane. Keep signed micro-USD strings intact until formatting for the viewer.
 * Display decimals can round small values or lose precision for large balances.
 */

export type SweepEstimateSource = 'openrouter' | 'wallet-only' | 'wallet-fallback';

export type SweepSkipReason = 'no-budget' | 'already-settled' | 'reclaim-pending';

export interface SweepPreviewRow {
  email: string | null;
  estimateSource: SweepEstimateSource;
  memberId: string;
  pendingPeriodAmountMicroUsd: string;
  period: string;
  periodAmountMicroUsd: string;
  publicCode: string | null;
  reclaimMicroUsd: string;
  settledUsageMicroUsd: string;
  skipReason?: SweepSkipReason;
  username: string | null;
}

export interface SweepPreview {
  currentOrgBalanceMicroUsd: string;
  memberCount: number;
  orgId: string;
  orgName: string;
  projectedOrgBalanceMicroUsd: string;
  rows: SweepPreviewRow[];
  skippedCount: number;
  totalReclaimMicroUsd: string;
}

export interface SweepResultRow {
  email: string | null;
  error?: string;
  memberId: string;
  publicCode: string | null;
  reclaimedMicroUsd: string;
  status: 'reclaimed' | 'skipped' | 'deferred';
  username: string | null;
}

export interface SweepResult {
  batchId: string;
  deferredCount: number;
  orgBalanceMicroUsd: string;
  reclaimedCount: number;
  rows: SweepResultRow[];
  skippedCount: number;
  totalReclaimedMicroUsd: string;
}
