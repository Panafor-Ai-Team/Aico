import type { DatabaseSync } from 'node:sqlite';

import { isManagedAutoModelId } from '@lobechat/business-const';
import { z } from 'zod';

export const billingHistoryLimit = 100;
const clockSkewMs = 2_000;
const settlementDelayMs = 5_000;
const localRunTimeoutMs = 5 * 60_000;

const statement = z
  .array(
    z.object({
      completionTokens: z.number().int().nonnegative(),
      costEstimated: z.boolean(),
      costMicroUsd: z
        .string()
        .regex(/^\d+$/u)
        .transform(Number)
        .pipe(z.number().int().nonnegative()),
      createdAt: z.iso.datetime({ offset: true }).transform(Date.parse),
      id: z.string().min(1).max(256),
      modelId: z.string().min(1).max(256),
      settlementStatus: z.string(),
      totalTokens: z.number().int().nonnegative(),
    }),
  )
  .max(billingHistoryLimit)
  .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length);

export type BillingUsageStatement = z.infer<typeof statement>;
type BillingUsageRow = BillingUsageStatement[number];

export function readBillingUsageStatement(data: unknown): BillingUsageStatement {
  const parsed = statement.safeParse(data);
  if (!parsed.success) throw new Error('PANABOT_UNAVAILABLE');
  return parsed.data;
}

type UsageReceipt = {
  completedAt: number;
  dispatchedAt: number;
  ledgerId: string | null;
  model: string;
  outputTokens: number | null;
  priced: number | null;
  receiptId: string;
  resolvedModelId: string | null;
  totalTokens: number;
};

export interface MatchedUsageCost {
  costMicroUsd: number;
  ledgerId: string;
  receiptId: string;
}

export function readUsageReceipts(
  db: DatabaseSync,
  history: BillingUsageStatement,
): UsageReceipt[] {
  if (!history.length) return [];
  const times = history.map(({ createdAt }) => createdAt);
  return db
    .prepare(
      `SELECT e.related_entity_id AS receiptId, e.at AS completedAt,
        json_extract(r.value, '$.dispatchedAt') AS dispatchedAt,
        json_extract(r.value, '$.model') AS model,
        json_extract(r.value, '$.resolvedModelId') AS resolvedModelId,
        json_extract(r.value, '$.totalTokens') AS totalTokens,
        json_extract(r.value, '$.usage.output') AS outputTokens,
        json_type(r.value, '$.usage.costUsd') IN ('integer', 'real') AS priced,
        cost.ledger_id AS ledgerId
      FROM events AS e
      JOIN runs ON runs.id = e.entity_id
      JOIN json_each(runs.data, '$.requests') AS r
        ON json_extract(r.value, '$.id') = e.related_entity_id
      LEFT JOIN matched_usage_costs AS cost ON cost.receipt_id = e.related_entity_id
      WHERE e.kind = 'model.completed' AND e.at BETWEEN ? AND ?
        AND json_extract(r.value, '$.status') = 'completed'
        AND json_type(r.value, '$.totalTokens') = 'integer'
        AND json_extract(r.value, '$.totalTokens') > 0`,
    )
    .all(
      Math.min(...times) - settlementDelayMs,
      Math.max(...times) + localRunTimeoutMs,
    ) as UsageReceipt[];
}

const normalizeModel = (model: string) => model.trim().toLowerCase();

export function matchUsageCosts(
  receipts: UsageReceipt[],
  history: BillingUsageStatement,
): MatchedUsageCost[] {
  if (!history.length) return [];
  // When the server capped the list, require the entire match window to be
  // present. A second matching request could otherwise be below the cutoff.
  const oldest = Math.min(...history.map(({ createdAt }) => createdAt));
  const used = new Set(receipts.flatMap(({ ledgerId }) => (ledgerId ? [ledgerId] : [])));
  const contenders = new Map<string, number>();
  const candidates = new Map<string, BillingUsageRow>();
  for (const receipt of receipts) {
    const earliest = receipt.dispatchedAt - clockSkewMs;
    const latest = receipt.completedAt + settlementDelayMs;
    if (receipt.completedAt < receipt.dispatchedAt) continue;
    const model =
      receipt.resolvedModelId ?? (isManagedAutoModelId(receipt.model) ? null : receipt.model);
    const nearby = history.filter(({ createdAt }) => createdAt >= earliest && createdAt <= latest);
    const matches = nearby.filter(
      (row) =>
        row.totalTokens === receipt.totalTokens &&
        (receipt.outputTokens === null || row.completionTokens === receipt.outputTokens) &&
        (model === null || normalizeModel(row.modelId) === normalizeModel(model)),
    );
    // All compatible windows reserve a row as a possible match, including
    // windows that already have a streamed price or cannot pick a unique row.
    for (const { id } of matches) contenders.set(id, (contenders.get(id) ?? 0) + 1);
    // An older Auto receipt lacks the actual routed model. Require the whole
    // window to have exactly one server request before using that request's cost.
    if (
      !receipt.priced &&
      !receipt.ledgerId &&
      matches.length === 1 &&
      (history.length < billingHistoryLimit || earliest > oldest) &&
      (model !== null || nearby.length === 1)
    ) {
      candidates.set(receipt.receiptId, matches[0]);
    }
  }
  return [...candidates].flatMap(([receiptId, row]) =>
    contenders.get(row.id) === 1 &&
    !used.has(row.id) &&
    !row.costEstimated &&
    (row.settlementStatus === 'shadow' || row.settlementStatus === 'synchronized')
      ? [{ costMicroUsd: row.costMicroUsd, ledgerId: row.id, receiptId }]
      : [],
  );
}
