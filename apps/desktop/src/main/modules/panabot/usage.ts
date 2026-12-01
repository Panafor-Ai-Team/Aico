import type { DatabaseSync } from 'node:sqlite';

import {
  BRANDING_NAME,
  isManagedAutoModelId,
  MANAGED_AUTO_MODEL_ID,
  OPENROUTER_AUTO_DISPLAY_NAME,
} from '@lobechat/business-const';
import { z } from 'zod';

import type {
  PanabotModelReceipt,
  PanabotUsageRange,
  PanabotUsageReport,
  PanabotUsageTotals,
} from '~common/panabot/contracts';

import { modelProvider } from './managedModel';

const dayMs = 86_400_000;
const query = z
  .object({
    agentId: z.string().uuid().optional(),
    endDate: z.iso.date(),
    startDate: z.iso.date(),
    timeZone: z.string().min(1).max(100),
  })
  .strict();

function dateFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone,
    year: 'numeric',
  });
}

export function readUsageRange(input: unknown): PanabotUsageRange {
  const parsed = query.safeParse(input);
  if (!parsed.success) throw new Error('PANABOT_REQUEST');
  const range = parsed.data;
  const days = (Date.parse(range.endDate) - Date.parse(range.startDate)) / dayMs + 1;
  if (days < 1 || days > 367) throw new Error('PANABOT_REQUEST');
  try {
    dateFormatter(range.timeZone);
  } catch {
    throw new Error('PANABOT_REQUEST');
  }
  return range;
}

function emptyTotals(): PanabotUsageTotals {
  return {
    assistantMessages: 0,
    cacheCreation: null,
    cachedInput: null,
    estimatedCostUsd: null,
    incompleteRecords: 0,
    missingUsageTurns: 0,
    output: null,
    processedTokens: 0,
    sessions: 0,
    turns: 0,
    uncachedInput: null,
    unpricedRecords: 0,
    userMessages: 0,
  };
}

function bucket() {
  return {
    assistants: new Set<string>(),
    sessions: new Set<string>(),
    totals: emptyTotals(),
    users: new Set<string>(),
  };
}

type Bucket = ReturnType<typeof bucket>;

function getBucket(map: Map<string, Bucket>, key: string): Bucket {
  let result = map.get(key);
  if (!result) {
    result = bucket();
    map.set(key, result);
  }
  return result;
}

const add = (existing: number | null, value?: number) =>
  value === undefined ? existing : (existing ?? 0) + value;
const tokens = (totals: PanabotUsageTotals) =>
  Math.max(0, totals.processedTokens - (totals.cachedInput ?? 0));

function addReceipt(
  group: Bucket,
  receipt: PanabotModelReceipt,
  session: string,
  user: string | undefined,
  assistant: string | undefined,
) {
  const { totals } = group;
  const { usage, totalTokens } = receipt;
  group.sessions.add(session);
  if (user) group.users.add(user);
  if (assistant) group.assistants.add(assistant);
  totals.turns += 1;
  totals.sessions = group.sessions.size;
  totals.userMessages = group.users.size;
  totals.assistantMessages = group.assistants.size;
  totals.processedTokens += totalTokens ?? 0;
  totals.cacheCreation = add(totals.cacheCreation, usage?.cacheCreation);
  totals.cachedInput = add(totals.cachedInput, usage?.cachedInput);
  totals.estimatedCostUsd = add(totals.estimatedCostUsd, usage?.costUsd);
  totals.output = add(totals.output, usage?.output);
  totals.uncachedInput = add(totals.uncachedInput, usage?.uncachedInput);
  if (totalTokens === undefined) totals.missingUsageTurns += 1;
  if (usage?.costUsd === undefined) totals.unpricedRecords += 1;
  if (usage?.output === undefined || usage?.uncachedInput === undefined)
    totals.incompleteRecords += 1;
}

function reportModel(id: string) {
  if (id === MANAGED_AUTO_MODEL_ID) {
    return { model: OPENROUTER_AUTO_DISPLAY_NAME, provider: OPENROUTER_AUTO_DISPLAY_NAME };
  }
  const provider = modelProvider(id);
  return { model: id, provider: provider || BRANDING_NAME };
}

type ReceiptRow = {
  assistant: number;
  bot: string;
  created: number;
  matchedCostMicroUsd: number | null;
  receipt: string;
  run: string;
  thread: string | null;
  updated: number;
};

export function readWorkspaceUsage(
  database: DatabaseSync,
  range: PanabotUsageRange,
): PanabotUsageReport {
  const formatter = dateFormatter(range.timeZone);
  const total = bucket();
  const agents = new Map<string, Bucket>();
  const models = new Map<string, Bucket>();
  const byDay = new Map<string, Bucket>();
  const byProvider = new Map<string, Map<string, Bucket>>();
  const start = Date.parse(range.startDate);
  const end = Date.parse(range.endDate);
  const min = start - dayMs;
  const max = end + 2 * dayMs;
  let latest = 0;

  // Coarse UTC bounds use the run's indexed update time. Local dates enforce the exact range.
  const rows = database
    .prepare(
      `
    SELECT runs.id AS run, runs.created_at AS created,
      json_extract(runs.data, '$.updatedAt') AS updated,
      json_extract(runs.data, '$.botId') AS bot,
      json_extract(runs.data, '$.threadId') AS thread,
      runs.status = 'succeeded' AND length(json_extract(runs.data, '$.result')) > 0 AS assistant,
      request.value AS receipt, cost.cost_micro_usd AS matchedCostMicroUsd
    FROM runs
    CROSS JOIN json_each(runs.data, '$.requests') AS request
    LEFT JOIN matched_usage_costs AS cost
      ON cost.receipt_id = json_extract(request.value, '$.id')
    WHERE json_extract(runs.data, '$.updatedAt') >= ? AND runs.created_at < ?
      ${range.agentId ? "AND json_extract(runs.data, '$.botId') = ?" : ''}
      AND json_extract(request.value, '$.status') = 'completed'
      AND json_extract(request.value, '$.dispatchedAt') >= ?
      AND json_extract(request.value, '$.dispatchedAt') < ?
  `,
    )
    .iterate(min, max, ...(range.agentId ? [range.agentId] : []), min, max);

  for (const row of rows as Iterable<ReceiptRow>) {
    const receipt = JSON.parse(row.receipt) as PanabotModelReceipt;
    const date = formatter.format(receipt.dispatchedAt);
    if (date < range.startDate || date > range.endDate) continue;
    if (row.matchedCostMicroUsd !== null) {
      receipt.usage ??= {};
      receipt.usage.costUsd ??= row.matchedCostMicroUsd / 1_000_000;
    }
    latest = Math.max(latest, receipt.dispatchedAt);
    const user = formatter.format(row.created) === date ? row.run : undefined;
    const assistant =
      row.assistant === 1 && formatter.format(row.updated) === date ? row.run : undefined;
    const session = row.thread ?? row.bot;
    const model = isManagedAutoModelId(receipt.model) ? MANAGED_AUTO_MODEL_ID : receipt.model;
    const { provider } = reportModel(model);
    const providers = byProvider.get(date) ?? new Map<string, Bucket>();
    byProvider.set(date, providers);
    for (const group of [
      total,
      getBucket(agents, row.bot),
      getBucket(models, model),
      getBucket(byDay, date),
      getBucket(providers, provider),
    ]) {
      addReceipt(group, receipt, session, user, assistant);
    }
  }

  const share = (group: Bucket) =>
    tokens(total.totals) ? tokens(group.totals) / tokens(total.totals) : 0;
  const daily: PanabotUsageReport['daily'] = [];
  const providerDaily: PanabotUsageReport['providerDaily'] = [];
  for (let day = start; day <= end; day += dayMs) {
    const date = new Date(day).toISOString().slice(0, 10);
    daily.push({ date, ...(byDay.get(date)?.totals ?? emptyTotals()) });
    for (const [provider, { totals }] of byProvider.get(date) ?? []) {
      const { cachedInput, estimatedCostUsd, processedTokens } = totals;
      providerDaily.push({ cachedInput, date, estimatedCostUsd, processedTokens, provider });
    }
  }
  const first = database.prepare('SELECT at FROM events ORDER BY seq LIMIT 1').get();
  return {
    ...range,
    agents: [...agents].map(([agentId, group]) => ({
      ...group.totals,
      agentId,
      share: share(group),
    })),
    collectionStartedAt: new Date(Number(first?.at ?? Date.now())).toISOString(),
    daily,
    models: [...models].map(([model, group]) => ({
      ...group.totals,
      ...reportModel(model),
      share: share(group),
    })),
    providerDaily,
    totals: total.totals,
    updatedAt: latest ? new Date(latest).toISOString() : null,
  };
}
