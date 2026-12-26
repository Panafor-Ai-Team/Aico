import { and, asc, eq, gt, inArray, lt, lte, sql } from 'drizzle-orm';

import {
  aicoLedgerState,
  type AicoLedgerStateItem,
  memberBudgetCycles,
  memberBudgets,
  type NewAicoLedgerState,
  organizations,
  orgGrantEvents,
  orgUsageEvents,
  type PanayarWalletItem,
  panayarWallets,
  type UsageHoldItem,
  usageHolds,
  usageLogs,
  userWallets,
  walletTransactions,
} from '../schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '../type';
import {
  applyMultiplierMicroUsd,
  billedUsageFromCapacity,
  currentCycleLimitMicroUsd,
  cycleRemainingMicroUsd,
} from '../utils/aicoMoney';
import type { OrgAssistantContext } from './organization/assistants';
import {
  readAuthorization,
  recordAuthorization,
  settlementAttribution,
} from './organization/attribution';

/**
 * Hold-and-settle usage ledger for managed traffic.
 *
 * Every managed upstream call reserves a hold *before* it is sent, with one
 * conditional UPDATE that only succeeds while the subject can still afford it.
 * Concurrent requests for the same subject queue on that row lock, so the sum
 * of their holds can never exceed what is available. When the call ends the
 * hold is settled: the actual charge moves into used, the reservation is
 * released, and one `usage_logs` row is written.
 *
 * Wallets are gated in RAW micro-USD (`raw_capacity - raw_used - raw_held`), the
 * unit a top-up bought, so no multiplier change ever revalues paid money.
 * Member budgets are gated in BILLED micro-USD like the rest of their columns.
 *
 * Lock order is always hold row → subject row, in place and in settle, so the
 * two can never deadlock each other.
 */

export const LEDGER_STATE_ID = 'default';

export type HoldSubject =
  | { type: 'panayar'; userId: string }
  | { type: 'wallet'; userId: string }
  | { budgetId: string; orgId: string; orgMemberId: string; type: 'budget'; userId: string };

export type HoldOperation =
  'chat' | 'embeddings' | 'image' | 'object' | 'transcribe' | 'tts' | 'video';

export type SettleReason =
  | 'estimate_aborted'
  | 'estimate_error'
  | 'estimate_no_usage'
  | 'expired'
  | 'not_metered'
  | 'released_rejected'
  | 'usage';

export interface SettleResult {
  settled: boolean;
  /**
   * Billed micro-USD a late settle charged above what its hold reserved. The
   * cycle it belonged to is closed and already refunded, so nothing could
   * charge it; the caller raises an alert. Absent when there is none.
   */
  unchargedMicroUsd?: number;
}

/** `available` is in the subject's unit: raw for wallet/panayar, billed for budget. */
export type HoldRefusal =
  | { available: number; reason: 'funds' }
  | { reason: 'concurrency' | 'inactive' | 'not_found' | 'renewal_blocked' | 'request_limit' };

export interface PlaceHoldParams {
  billingSource: 'organization' | 'panayar' | 'personal';
  captureAttribution?: boolean;
  estInputTokens: number;
  /** Raw micro-USD; the budget hold is this with `multiplierBp` applied. */
  holdRawMicroUsd: number;
  maxOpenHolds: number;
  maxOutputTokens: number;
  modelId: string;
  modelMultiplierBp: number;
  /** Platform multiplier in force at hold time. */
  multiplierBp: number;
  operation: HoldOperation;
  orgAssistant?: OrgAssistantContext;
  pricedModelId: string | null;
  requestedModelId?: string;
  subject: HoldSubject;
  ttlSeconds: number;
  videoTaskId?: string;
}

export interface SettleTokens {
  completion: number;
  prompt: number;
  reasoning: number;
  total: number;
}

export interface SettleParams {
  /** Actual raw cost. Honored for `usage` and `estimate_*` settles (QA M08). */
  chargedRawMicroUsd?: number;
  rawCostMicroUsd?: number | null;
  reason: SettleReason;
  resolvedModelId?: string | null;
  tokens?: SettleTokens | null;
}

export type PlaceHoldResult = { holdId: string; ok: true } | { ok: false; refusal: HoldRefusal };

const EXPIRED_SELF_HEAL_LIMIT = 20;

const toInt = (value: unknown): number => {
  const n = Math.trunc(Number(value ?? 0));
  return Number.isFinite(n) ? n : 0;
};

const nonNegInt = (value: unknown): number => Math.max(0, toInt(value));

const intOrNull = (value: unknown): number | null =>
  value === null || value === undefined ? null : nonNegInt(value);

/** A cost measured by a shadow hold; the subject's balance was not touched by it. */
export const SHADOW_SETTLEMENT_STATUS = 'shadow';

/**
 * N10 (these are functions, not constants: a module-level `sql` template would run
 * at import time and break any test that mocks `drizzle-orm`).
 *
 * A shadow call settled without a measured figure (aborted, errored, no
 * usage chunk, expired) is logged at the full hold — an upper bound nothing was
 * debited for, since the real spend of a shadow call is the key counter. Reports
 * that add up `usage_logs.cost_micro_usd` must not present that as spend.
 * Enforce rows are real charges whatever the reason, so only shadow rows count
 * as unmeasured. Needs `usage_logs` left-joined to `usage_holds` on `hold_id`.
 */
export const unmeasuredShadowSql = () =>
  sql`(${usageLogs.settlementStatus} = ${SHADOW_SETTLEMENT_STATUS} AND ${usageHolds.settleReason} IS DISTINCT FROM 'usage')`;

/** The logged cost, or 0 for a row that is only an estimate (see {@link unmeasuredShadowSql}). */
export const measuredCostSql = () =>
  sql<number>`CASE WHEN ${unmeasuredShadowSql()} THEN 0 ELSE ${usageLogs.costMicroUsd} END`;

/** The logged cost of rows that are only an estimate: the upper bound, kept apart. */
export const unmeasuredCostSql = () =>
  sql<number>`CASE WHEN ${unmeasuredShadowSql()} THEN ${usageLogs.costMicroUsd} ELSE 0 END`;

const settlementStatusFor = (reason: SettleReason): string => {
  if (reason === 'usage') return 'synchronized';
  if (reason === 'released_rejected' || reason === 'not_metered') return 'released';
  return 'estimated';
};

export class AicoUsageLedgerModel {
  constructor(private readonly db: LobeChatDatabase) {}

  // ─── Panayar hidden wallet ───────────────────────────────────────────

  getPanayarWallet = async (userId: string): Promise<PanayarWalletItem | undefined> => {
    const [row] = await this.db
      .select()
      .from(panayarWallets)
      .where(eq(panayarWallets.userId, userId))
      .limit(1);
    return row;
  };

  /**
   * Idempotently provisions a user's hidden Panayar wallet with the configured
   * raw micro-USD cap and optional max request count. Never overwrites existing
   * spend or an operator-deactivated row.
   */
  ensurePanayarWallet = async (params: {
    maxRequests: number | null;
    rawCapacityMicroUsd: number;
    userId: string;
  }): Promise<PanayarWalletItem> => {
    const existing = await this.getPanayarWallet(params.userId);
    if (existing) return existing;

    const [created] = await this.db
      .insert(panayarWallets)
      .values({
        maxRequests: params.maxRequests,
        rawCapacityMicroUsd: nonNegInt(params.rawCapacityMicroUsd),
        userId: params.userId,
      })
      .onConflictDoNothing({ target: panayarWallets.userId })
      .returning();

    if (created) return created;

    const raced = await this.getPanayarWallet(params.userId);
    if (!raced) throw new Error('PANAYAR_WALLET_PROVISION_FAILED');
    return raced;
  };

  // ─── Place ───────────────────────────────────────────────────────────

  placeHold = async (params: PlaceHoldParams): Promise<PlaceHoldResult> => {
    const holdRaw = nonNegInt(params.holdRawMicroUsd);
    const holdBilled = applyMultiplierMicroUsd(holdRaw, params.multiplierBp);
    const maxOpen = Math.max(1, toInt(params.maxOpenHolds));
    const { subject } = params;

    return this.db.transaction(async (tx) => {
      await this.settleExpiredForSubject(tx, subject);

      let budgetEpoch: number | null = null;

      if (subject.type === 'panayar') {
        const rows = await tx
          .update(panayarWallets)
          .set({
            openHolds: sql`${panayarWallets.openHolds} + 1`,
            rawHeldMicroUsd: sql`${panayarWallets.rawHeldMicroUsd} + ${holdRaw}`,
            requestCount: sql`${panayarWallets.requestCount} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(panayarWallets.userId, subject.userId),
              eq(panayarWallets.isActive, true),
              lt(panayarWallets.openHolds, maxOpen),
              sql`(${panayarWallets.maxRequests} IS NULL OR ${panayarWallets.requestCount} < ${panayarWallets.maxRequests})`,
              sql`${panayarWallets.rawCapacityMicroUsd} - ${panayarWallets.rawUsedMicroUsd} - ${panayarWallets.rawHeldMicroUsd} >= ${holdRaw}`,
            ),
          )
          .returning({ id: panayarWallets.id });

        if (rows.length === 0) {
          return { ok: false, refusal: await this.classifyPanayarRefusal(tx, subject, maxOpen) };
        }
      } else if (subject.type === 'wallet') {
        const rows = await tx
          .update(userWallets)
          .set({
            openHolds: sql`${userWallets.openHolds} + 1`,
            rawHeldMicroUsd: sql`${userWallets.rawHeldMicroUsd} + ${holdRaw}`,
          })
          .where(
            and(
              eq(userWallets.userId, subject.userId),
              eq(userWallets.isActive, true),
              lt(userWallets.openHolds, maxOpen),
              sql`${userWallets.rawCapacityMicroUsd} - ${userWallets.rawUsedMicroUsd} - ${userWallets.rawHeldMicroUsd} >= ${holdRaw}`,
            ),
          )
          .returning({ id: userWallets.id });

        if (rows.length === 0) {
          return { ok: false, refusal: await this.classifyWalletRefusal(tx, subject, maxOpen) };
        }
      } else {
        const rows = await tx
          .update(memberBudgets)
          .set({
            heldMicroUsd: sql`${memberBudgets.heldMicroUsd} + ${holdBilled}`,
            openHolds: sql`${memberBudgets.openHolds} + 1`,
          })
          .where(
            and(
              eq(memberBudgets.id, subject.budgetId),
              eq(memberBudgets.orgMemberId, subject.orgMemberId),
              eq(memberBudgets.orgId, subject.orgId),
              eq(memberBudgets.isActive, true),
              eq(memberBudgets.renewalStatus, 'active'),
              lt(memberBudgets.openHolds, maxOpen),
              sql`(CASE WHEN ${memberBudgets.periodAmountMicroUsd} > 0 THEN ${memberBudgets.periodAmountMicroUsd} ELSE GREATEST(0, ${memberBudgets.reservedMicroUsd} - COALESCE(${memberBudgets.pendingPeriodAmountMicroUsd}, 0)) END) - GREATEST(${memberBudgets.settledUsageMicroUsd}, 0) - ${memberBudgets.heldMicroUsd} >= ${holdBilled}`,
            ),
          )
          .returning({ ledgerEpoch: memberBudgets.ledgerEpoch });

        if (rows.length === 0) {
          return { ok: false, refusal: await this.classifyBudgetRefusal(tx, subject, maxOpen) };
        }
        budgetEpoch = rows[0].ledgerEpoch;
      }

      const snapshot = params.captureAttribution ? await readAuthorization(tx, params) : null;
      const [hold] = await tx
        .insert(usageHolds)
        .values({
          ...this.holdRowValues(params, holdRaw, holdBilled),
          ...snapshot,
          budgetEpoch,
          mode: 'enforce',
        })
        .returning({ id: usageHolds.id });

      if (snapshot) await recordAuthorization(tx, hold.id, params.subject, snapshot, 'enforce');
      return { holdId: hold.id, ok: true };
    });
  };

  /**
   * Records what enforce would have done without touching the subject. Shadow
   * holds are settled like real ones so their actual/hold ratio can be measured.
   */
  recordShadowHold = async (
    params: PlaceHoldParams & { refuseReason: string | null; wouldRefuse: boolean },
  ): Promise<string> => {
    const holdRaw = nonNegInt(params.holdRawMicroUsd);
    const holdBilled = applyMultiplierMicroUsd(holdRaw, params.multiplierBp);
    return this.db.transaction(async (tx) => {
      const snapshot = params.captureAttribution ? await readAuthorization(tx, params) : null;
      const [hold] = await tx
        .insert(usageHolds)
        .values({
          ...this.holdRowValues(params, holdRaw, holdBilled),
          ...snapshot,
          mode: 'shadow',
          refuseReason: params.refuseReason,
          wouldRefuse: params.wouldRefuse,
        })
        .returning({ id: usageHolds.id });
      if (snapshot)
        await recordAuthorization(
          tx,
          hold.id,
          params.subject,
          snapshot,
          'shadow',
          params.videoTaskId,
        );
      return hold.id;
    });
  };

  /**
   * Approximate refusal enforce would give, from legacy figures. Ledger columns
   * are not maintained outside enforce, so this uses `settled_usage` instead.
   */
  shadowAvailability = async (params: {
    holdBilledMicroUsd: number;
    maxOpenHolds: number;
    subject: HoldSubject;
  }): Promise<HoldRefusal | null> => {
    const { subject } = params;
    const holdBilled = nonNegInt(params.holdBilledMicroUsd);
    const maxOpen = Math.max(1, toInt(params.maxOpenHolds));

    if (subject.type === 'panayar') {
      const wallet = await this.getPanayarWallet(subject.userId);
      if (!wallet) return { reason: 'not_found' };
      if (!wallet.isActive) return { reason: 'inactive' };
      if (toInt(wallet.openHolds) >= maxOpen) return { reason: 'concurrency' };
      if (wallet.maxRequests !== null && toInt(wallet.requestCount) >= toInt(wallet.maxRequests)) {
        return { reason: 'request_limit' };
      }
      const available =
        toInt(wallet.rawCapacityMicroUsd) -
        toInt(wallet.rawUsedMicroUsd) -
        toInt(wallet.rawHeldMicroUsd);
      if (available < holdBilled) return { available: Math.max(0, available), reason: 'funds' };
      return null;
    }

    if (subject.type === 'wallet') {
      const wallet = await this.db.query.userWallets.findFirst({
        where: eq(userWallets.userId, subject.userId),
      });
      if (!wallet) return { reason: 'not_found' };
      if (!wallet.isActive) return { reason: 'inactive' };
      const open = await this.countOpenShadowHolds(
        and(eq(usageHolds.userId, subject.userId), eq(usageHolds.subjectType, 'wallet')),
      );
      if (open >= maxOpen) return { reason: 'concurrency' };
      const available =
        toInt(wallet.balanceMicroUsd) - Math.max(0, toInt(wallet.settledUsageMicroUsd));
      if (available < holdBilled) return { available: Math.max(0, available), reason: 'funds' };
      return null;
    }

    const budget = await this.db.query.memberBudgets.findFirst({
      where: and(
        eq(memberBudgets.id, subject.budgetId),
        eq(memberBudgets.orgMemberId, subject.orgMemberId),
      ),
    });
    if (!budget) return { reason: 'not_found' };
    if (!budget.isActive) return { reason: 'inactive' };
    if (budget.renewalStatus !== 'active') return { reason: 'renewal_blocked' };
    const open = await this.countOpenShadowHolds(eq(usageHolds.budgetId, subject.budgetId));
    if (open >= maxOpen) return { reason: 'concurrency' };
    const available = cycleRemainingMicroUsd(budget);
    if (available < holdBilled) return { available, reason: 'funds' };
    return null;
  };

  // ─── Settle ──────────────────────────────────────────────────────────

  /** Idempotent: a hold that is no longer open is left untouched. */
  settleHold = async (holdId: string, params: SettleParams): Promise<SettleResult> =>
    this.db.transaction(async (tx) => this.settleInTx(tx, holdId, params));

  /**
   * Charges every open hold past its deadline in full (both modes). Each hold
   * settles in its own transaction so one failure cannot stall the batch.
   */
  expireHolds = async (params: { limit: number }): Promise<number> => {
    const due = await this.db
      .select({ id: usageHolds.id })
      .from(usageHolds)
      .where(and(eq(usageHolds.status, 'open'), lt(usageHolds.expiresAt, sql`now()`)))
      .orderBy(asc(usageHolds.expiresAt))
      .limit(Math.max(1, toInt(params.limit)));

    let expired = 0;
    for (const { id } of due) {
      const { settled } = await this.settleHold(id, { reason: 'expired' });
      if (settled) expired += 1;
    }
    return expired;
  };

  // ─── Aggregates ──────────────────────────────────────────────────────

  aggregateOpenHoldsRaw = async (): Promise<number> => {
    const [row] = await this.db
      .select({ total: sql<string>`COALESCE(SUM(${usageHolds.holdRawMicroUsd}), 0)` })
      .from(usageHolds)
      .where(and(eq(usageHolds.mode, 'enforce'), eq(usageHolds.status, 'open')));
    return toInt(row?.total);
  };

  /** Raw charged by enforce holds settled in `(from, to]`. */
  sumChargedRaw = async (params: { from: Date; to: Date }): Promise<number> => {
    const [row] = await this.db
      .select({ total: sql<string>`COALESCE(SUM(${usageHolds.chargedRawMicroUsd}), 0)` })
      .from(usageHolds)
      .where(
        and(
          eq(usageHolds.mode, 'enforce'),
          inArray(usageHolds.status, ['settled', 'expired']),
          gt(usageHolds.settledAt, params.from),
          lte(usageHolds.settledAt, params.to),
        ),
      );
    return toInt(row?.total);
  };

  countOpenEnforceHolds = async (): Promise<number> => {
    const [row] = await this.db
      .select({ count: sql<string>`COUNT(*)` })
      .from(usageHolds)
      .where(and(eq(usageHolds.mode, 'enforce'), eq(usageHolds.status, 'open')));
    return toInt(row?.count);
  };

  // ─── State ───────────────────────────────────────────────────────────

  getState = async (): Promise<AicoLedgerStateItem> => {
    const existing = await this.db.query.aicoLedgerState.findFirst({
      where: eq(aicoLedgerState.id, LEDGER_STATE_ID),
    });
    if (existing) return existing;

    // The migration seeds this row; recreate it rather than fail if it was lost.
    await this.db.insert(aicoLedgerState).values({ id: LEDGER_STATE_ID }).onConflictDoNothing();
    const created = await this.db.query.aicoLedgerState.findFirst({
      where: eq(aicoLedgerState.id, LEDGER_STATE_ID),
    });
    if (!created) throw new Error('LEDGER_STATE_MISSING');
    return created;
  };

  updateState = async (patch: Partial<Omit<NewAicoLedgerState, 'id'>>): Promise<void> => {
    await this.getState();
    await this.db
      .update(aicoLedgerState)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(aicoLedgerState.id, LEDGER_STATE_ID));
  };

  /** Cross-process single flight for the float refresh: at most one claim per 30s. */
  claimFloatRefresh = async (): Promise<boolean> => {
    await this.getState();
    const rows = await this.db
      .update(aicoLedgerState)
      .set({ floatRefreshClaimedAt: sql`now()` })
      .where(
        and(
          eq(aicoLedgerState.id, LEDGER_STATE_ID),
          sql`(${aicoLedgerState.floatRefreshClaimedAt} IS NULL OR ${aicoLedgerState.floatRefreshClaimedAt} < now() - interval '30 seconds')`,
        ),
      )
      .returning({ id: aicoLedgerState.id });
    return rows.length > 0;
  };

  // ─── Internals ───────────────────────────────────────────────────────

  private holdRowValues = (params: PlaceHoldParams, holdRaw: number, holdBilled: number) => {
    const { subject } = params;
    return {
      billingSource: params.billingSource,
      budgetId: subject.type === 'budget' ? subject.budgetId : null,
      estInputTokens: nonNegInt(params.estInputTokens),
      expiresAt: sql`now() + make_interval(secs => ${Math.max(1, toInt(params.ttlSeconds))})`,
      holdMicroUsd: holdBilled,
      holdRawMicroUsd: holdRaw,
      maxOutputTokens: nonNegInt(params.maxOutputTokens),
      modelId: params.modelId,
      modelMultiplierBp: toInt(params.modelMultiplierBp) || 10_000,
      multiplierBp: toInt(params.multiplierBp),
      operation: params.operation,
      orgId: subject.type === 'budget' ? subject.orgId : null,
      orgMemberId: subject.type === 'budget' ? subject.orgMemberId : null,
      pricedModelId: params.pricedModelId,
      subjectType: subject.type,
      unit: subject.type === 'budget' ? 'billed' : 'raw',
      userId: subject.userId,
    } as const;
  };

  private countOpenShadowHolds = async (where: ReturnType<typeof and>): Promise<number> => {
    const [row] = await this.db
      .select({ count: sql<string>`COUNT(*)` })
      .from(usageHolds)
      .where(and(eq(usageHolds.mode, 'shadow'), eq(usageHolds.status, 'open'), where));
    return toInt(row?.count);
  };

  /**
   * Settles this subject's own overdue enforce holds before placing a new one,
   * so a crashed process cannot keep a subject's balance reserved until the
   * maintenance cron runs.
   */
  private settleExpiredForSubject = async (tx: Transaction, subject: HoldSubject) => {
    const subjectFilter =
      subject.type === 'panayar'
        ? and(eq(usageHolds.userId, subject.userId), eq(usageHolds.subjectType, 'panayar'))
        : subject.type === 'wallet'
          ? and(eq(usageHolds.userId, subject.userId), eq(usageHolds.subjectType, 'wallet'))
          : eq(usageHolds.budgetId, subject.budgetId);

    const expired = await tx
      .select({ id: usageHolds.id })
      .from(usageHolds)
      .where(
        and(
          eq(usageHolds.mode, 'enforce'),
          eq(usageHolds.status, 'open'),
          lt(usageHolds.expiresAt, sql`now()`),
          subjectFilter,
        ),
      )
      .limit(EXPIRED_SELF_HEAL_LIMIT)
      .for('update', { skipLocked: true });

    for (const { id } of expired) {
      await this.settleInTx(tx, id, { reason: 'expired' });
    }
  };

  private classifyPanayarRefusal = async (
    tx: Transaction,
    subject: Extract<HoldSubject, { type: 'panayar' }>,
    maxOpen: number,
  ): Promise<HoldRefusal> => {
    const [wallet] = await tx
      .select()
      .from(panayarWallets)
      .where(eq(panayarWallets.userId, subject.userId))
      .limit(1);
    if (!wallet) return { reason: 'not_found' };
    if (!wallet.isActive) return { reason: 'inactive' };
    if (toInt(wallet.openHolds) >= maxOpen) return { reason: 'concurrency' };
    if (wallet.maxRequests !== null && toInt(wallet.requestCount) >= toInt(wallet.maxRequests)) {
      return { reason: 'request_limit' };
    }
    const available =
      toInt(wallet.rawCapacityMicroUsd) -
      toInt(wallet.rawUsedMicroUsd) -
      toInt(wallet.rawHeldMicroUsd);
    return { available: Math.max(0, available), reason: 'funds' };
  };

  private classifyWalletRefusal = async (
    tx: Transaction,
    subject: Extract<HoldSubject, { type: 'wallet' }>,
    maxOpen: number,
  ): Promise<HoldRefusal> => {
    const [wallet] = await tx
      .select()
      .from(userWallets)
      .where(eq(userWallets.userId, subject.userId))
      .limit(1);
    if (!wallet) return { reason: 'not_found' };
    if (!wallet.isActive) return { reason: 'inactive' };
    if (toInt(wallet.openHolds) >= maxOpen) return { reason: 'concurrency' };
    const available =
      toInt(wallet.rawCapacityMicroUsd) -
      toInt(wallet.rawUsedMicroUsd) -
      toInt(wallet.rawHeldMicroUsd);
    return { available: Math.max(0, available), reason: 'funds' };
  };

  private classifyBudgetRefusal = async (
    tx: Transaction,
    subject: Extract<HoldSubject, { type: 'budget' }>,
    maxOpen: number,
  ): Promise<HoldRefusal> => {
    const [budget] = await tx
      .select()
      .from(memberBudgets)
      .where(
        and(
          eq(memberBudgets.id, subject.budgetId),
          eq(memberBudgets.orgMemberId, subject.orgMemberId),
        ),
      )
      .limit(1);
    if (!budget) return { reason: 'not_found' };
    if (!budget.isActive) return { reason: 'inactive' };
    if (budget.renewalStatus !== 'active') return { reason: 'renewal_blocked' };
    if (toInt(budget.openHolds) >= maxOpen) return { reason: 'concurrency' };
    const available =
      currentCycleLimitMicroUsd(budget) -
      Math.max(0, toInt(budget.settledUsageMicroUsd)) -
      toInt(budget.heldMicroUsd);
    return { available: Math.max(0, available), reason: 'funds' };
  };

  private chargedRawFor = (hold: UsageHoldItem, params: SettleParams): number => {
    switch (params.reason) {
      case 'usage': {
        // A usage settle without a figure is charged the hold, never zero.
        return params.chargedRawMicroUsd === undefined
          ? nonNegInt(hold.holdRawMicroUsd)
          : nonNegInt(params.chargedRawMicroUsd);
      }
      case 'estimate_no_usage':
      case 'estimate_error':
      case 'estimate_aborted': {
        // QA M08 follow-up: no-usage settlements carry the hooks' estimated
        // actual (input-only) cost — honor it, capped at the reservation.
        // No figure keeps the previous full-hold charge (e.g. expiry).
        return params.chargedRawMicroUsd === undefined
          ? nonNegInt(hold.holdRawMicroUsd)
          : Math.min(nonNegInt(hold.holdRawMicroUsd), nonNegInt(params.chargedRawMicroUsd));
      }
      case 'released_rejected':
      case 'not_metered': {
        return 0;
      }
      default: {
        return nonNegInt(hold.holdRawMicroUsd);
      }
    }
  };

  /**
   * A hold that settles after the cycle it was placed in was closed. The close
   * counted the whole hold as used and parked what it withheld in the budget's
   * `closed_hold_pool_micro_usd`; what the hold did not use goes back to the org
   * from there, never more than the pool holds. Never throws: failing here would
   * roll back the settle and expiry would then charge the full hold.
   */
  private settleLate = async (
    tx: Transaction,
    hold: UsageHoldItem,
    figures: {
      budget: { closedHoldPoolMicroUsd: number; orgId: string };
      chargedBilled: number;
      holdBilled: number;
    },
  ): Promise<SettleResult> => {
    const { budget, chargedBilled, holdBilled } = figures;
    const pool = Math.max(0, toInt(budget.closedHoldPoolMicroUsd));
    const release = Math.min(holdBilled, pool);
    const credit = Math.min(Math.max(0, holdBilled - chargedBilled), release);
    const unchargedMicroUsd = Math.max(0, chargedBilled - holdBilled);
    const result: SettleResult = {
      settled: true,
      ...(unchargedMicroUsd > 0 ? { unchargedMicroUsd } : {}),
    };

    if (release > 0 && hold.budgetId) {
      await tx
        .update(memberBudgets)
        .set({
          closedHoldPoolMicroUsd: sql`GREATEST(0, ${memberBudgets.closedHoldPoolMicroUsd} - ${release})`,
        })
        .where(eq(memberBudgets.id, hold.budgetId));
    }
    if (hold.budgetId && hold.budgetEpoch !== null && hold.orgMemberId) {
      const [cycle] = await tx
        .select({ generation: memberBudgetCycles.generation })
        .from(memberBudgetCycles)
        .where(
          and(
            eq(memberBudgetCycles.orgId, budget.orgId),
            eq(memberBudgetCycles.orgMemberId, hold.orgMemberId),
            eq(memberBudgetCycles.budgetId, hold.budgetId),
            eq(memberBudgetCycles.epoch, hold.budgetEpoch),
          ),
        );
      if (cycle)
        await tx
          .insert(orgGrantEvents)
          .values({
            orgId: budget.orgId,
            orgMemberId: hold.orgMemberId,
            generation: cycle.generation,
            budgetId: hold.budgetId,
            epoch: hold.budgetEpoch,
            sourceId: hold.id,
            kind: 'late-charge',
            amount: Math.min(chargedBilled, holdBilled),
            teamId: hold.teamId,
          })
          .onConflictDoNothing();
    }
    if (credit <= 0) return result;

    // Budget row first (held since the settle update), then the org: the order
    // renewal and reclaim take their locks in.
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, budget.orgId))
      .limit(1)
      .for('update');
    // A deleted org forfeited its wallet; crediting it would recreate a balance
    // on a tombstone.
    if (!org || org.status === 'deleted') return result;

    const balanceBefore = toInt(org.walletBalanceMicroUsd);
    const [updated] = await tx
      .update(organizations)
      .set({ walletBalanceMicroUsd: sql`${organizations.walletBalanceMicroUsd} + ${credit}` })
      .where(eq(organizations.id, org.id))
      .returning({ walletBalanceMicroUsd: organizations.walletBalanceMicroUsd });
    await tx.insert(walletTransactions).values({
      amountMicroUsd: credit,
      amountToman: 0,
      balanceAfterMicroUsd: toInt(updated?.walletBalanceMicroUsd),
      balanceBeforeMicroUsd: balanceBefore,
      description: `Late settle refund for hold ${hold.id}`,
      metadata: {
        chargedMicroUsd: chargedBilled,
        heldMicroUsd: holdBilled,
        holdId: hold.id,
        reason: 'late_settle',
      },
      orgId: org.id,
      orgMemberId: hold.orgMemberId,
      type: 'period_refund',
      userId: hold.userId,
    });
    return result;
  };

  private settleInTx = async (
    tx: Transaction,
    holdId: string,
    params: SettleParams,
  ): Promise<SettleResult> => {
    const [hold] = await tx
      .select()
      .from(usageHolds)
      .where(and(eq(usageHolds.id, holdId), eq(usageHolds.status, 'open')))
      .limit(1)
      .for('update');
    if (!hold) return { settled: false };

    const chargedRaw = this.chargedRawFor(hold, params);
    const chargedBilled = applyMultiplierMicroUsd(chargedRaw, hold.multiplierBp);
    const tokens = params.tokens ?? null;

    await tx
      .update(usageHolds)
      .set({
        chargedMicroUsd: chargedBilled,
        chargedRawMicroUsd: chargedRaw,
        completionTokens: intOrNull(tokens?.completion),
        promptTokens: intOrNull(tokens?.prompt),
        rawCostMicroUsd: intOrNull(params.rawCostMicroUsd),
        reasoningTokens: intOrNull(tokens?.reasoning),
        resolvedModelId: params.resolvedModelId ?? null,
        settleReason: params.reason,
        settledAt: sql`now()`,
        status: params.reason === 'expired' ? 'expired' : 'settled',
        totalTokens: intOrNull(tokens?.total),
      })
      .where(eq(usageHolds.id, hold.id));

    // Every settled call leaves one priced `usage_logs` row, in both modes: this
    // is the per-request cost trail.
    const [log] = await tx
      .insert(usageLogs)
      .values({
        ...settlementAttribution(hold),
        billingSource: hold.billingSource,
        completionTokens: nonNegInt(tokens?.completion),
        costMicroUsd: chargedBilled,
        holdId: hold.id,
        modelId: params.resolvedModelId ?? hold.modelId,
        multiplierBp: hold.multiplierBp,
        orgId: hold.orgId,
        orgMemberId: hold.orgMemberId,
        promptTokens: nonNegInt(tokens?.prompt),
        // Shadow holds carry the same per-request cost, but nothing was debited
        // from the subject — the status says so.
        settlementStatus:
          hold.mode === 'enforce' ? settlementStatusFor(params.reason) : SHADOW_SETTLEMENT_STATUS,
        totalTokens: nonNegInt(tokens?.total),
        userId: hold.userId,
      })
      .onConflictDoNothing({ target: usageLogs.holdId })
      .returning({ id: usageLogs.id });
    if (hold.orgId && hold.authorizedAt && log) {
      await tx
        .update(orgUsageEvents)
        .set({
          completedAt: sql`clock_timestamp()`,
          outcome: params.reason,
          resolvedModelId: params.resolvedModelId ?? null,
          usageLogId: log.id,
        })
        .where(and(eq(orgUsageEvents.holdId, hold.id), eq(orgUsageEvents.orgId, hold.orgId)));
    }

    if (hold.mode !== 'enforce') return { settled: true };

    if (hold.subjectType === 'panayar') {
      const releaseRequest =
        params.reason === 'released_rejected' || params.reason === 'not_metered';
      await tx
        .update(panayarWallets)
        .set({
          openHolds: sql`GREATEST(0, ${panayarWallets.openHolds} - 1)`,
          rawHeldMicroUsd: sql`GREATEST(0, ${panayarWallets.rawHeldMicroUsd} - ${nonNegInt(hold.holdRawMicroUsd)})`,
          rawUsedMicroUsd: sql`${panayarWallets.rawUsedMicroUsd} + ${chargedRaw}`,
          ...(releaseRequest
            ? { requestCount: sql`GREATEST(0, ${panayarWallets.requestCount} - 1)` }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(panayarWallets.userId, hold.userId));
    } else if (hold.subjectType === 'wallet') {
      const [wallet] = await tx
        .update(userWallets)
        .set({
          openHolds: sql`GREATEST(0, ${userWallets.openHolds} - 1)`,
          rawHeldMicroUsd: sql`GREATEST(0, ${userWallets.rawHeldMicroUsd} - ${nonNegInt(hold.holdRawMicroUsd)})`,
          rawUsedMicroUsd: sql`${userWallets.rawUsedMicroUsd} + ${chargedRaw}`,
        })
        .where(eq(userWallets.userId, hold.userId))
        .returning({
          balanceMicroUsd: userWallets.balanceMicroUsd,
          rawCapacityMicroUsd: userWallets.rawCapacityMicroUsd,
          rawUsedMicroUsd: userWallets.rawUsedMicroUsd,
        });

      if (wallet) {
        // Keep the figure the wallet UI already reads in step with the ledger.
        await tx
          .update(userWallets)
          .set({
            lastSyncError: null,
            lastSyncStatus: 'synced',
            lastSyncedAt: new Date(),
            settledUsageMicroUsd: billedUsageFromCapacity({
              balanceMicroUsd: wallet.balanceMicroUsd,
              fallbackBp: hold.multiplierBp,
              rawCapacityMicroUsd: wallet.rawCapacityMicroUsd,
              rawUsageMicroUsd: wallet.rawUsedMicroUsd,
            }),
          })
          .where(eq(userWallets.userId, hold.userId));
      }
    } else if (hold.budgetId) {
      const holdEpoch = toInt(hold.budgetEpoch);
      const holdBilled = nonNegInt(hold.holdMicroUsd);
      // Holds belong to the cycle they were placed in. A close (renewal or
      // reclaim) zeroes `held` and `open_holds` for the cycle it ends, so a hold
      // that settles afterwards must not take anything off the next cycle's
      // counters, and its charge must not land in the new cycle either.
      const inCycle = sql`${memberBudgets.ledgerEpoch} = ${holdEpoch}`;
      const [budget] = await tx
        .update(memberBudgets)
        .set({
          heldMicroUsd: sql`CASE WHEN ${inCycle} THEN GREATEST(0, ${memberBudgets.heldMicroUsd} - ${holdBilled}) ELSE ${memberBudgets.heldMicroUsd} END`,
          lastSyncStatus: 'synced',
          lastSyncedAt: new Date(),
          openHolds: sql`CASE WHEN ${inCycle} THEN GREATEST(0, ${memberBudgets.openHolds} - 1) ELSE ${memberBudgets.openHolds} END`,
          settledUsageMicroUsd: sql`CASE WHEN ${inCycle} THEN ${memberBudgets.settledUsageMicroUsd} + ${chargedBilled} ELSE ${memberBudgets.settledUsageMicroUsd} END`,
        })
        .where(eq(memberBudgets.id, hold.budgetId))
        .returning({
          closedHoldPoolMicroUsd: memberBudgets.closedHoldPoolMicroUsd,
          ledgerEpoch: memberBudgets.ledgerEpoch,
          orgId: memberBudgets.orgId,
        });

      if (budget && toInt(budget.ledgerEpoch) !== holdEpoch) {
        return this.settleLate(tx, hold, {
          budget,
          chargedBilled,
          holdBilled,
        });
      }
    }

    return { settled: true };
  };
}
