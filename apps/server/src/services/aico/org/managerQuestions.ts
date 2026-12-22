import { TRPCError } from '@trpc/server';
import { z } from 'zod';

export const managerTool = z.enum([
  'summary',
  'topics',
  'trend',
  'members',
  'recommendations',
  'assistants',
]);
type Tool = z.infer<typeof managerTool>;
export const managerQuestion = z
  .string()
  .trim()
  .min(2)
  .max(400)
  .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value));

// Only determine the report view. Actor, scope, dates and report values can
// never be extracted from the question or provided by a model.
const intents: [Tool, RegExp][] = [
  [
    'recommendations',
    /\b(recommend\w*|suggest\w*|recommand\w*|conseil\w*|optimis\w*)\b|پیشنهاد|توصیه|建议|推荐/iu,
  ],
  ['assistants', /\b(assistants?|agents?)\b|دستیار|助手|智能体/iu],
  [
    'trend',
    /\b(trends?|daily|day by day|over time|tendance\w*|chaque jour|par jour|quotidien\w*)\b|روند|روزانه|هر روز|趋势|每天|每日/iu,
  ],
  [
    'topics',
    /\b(topics?|categor\w*|breakdown|sujets?|catégories?|répartition)\b|دسته|موضوع|تفکیک|类别|分类|主题/iu,
  ],
  ['members', /\b(members?|roster|seats?|membres?|effectif\w*)\b|اعضا|عضو|کاربر|成员|人数/iu],
  [
    'summary',
    /\b(total\w*|summary|spen[dt]\w*|costs?|usage|requests?|overview|combien|dépens\w*|coûts?|résumé|utilisation|requêtes?)\b|چقدر|مجموع|خلاصه|هزینه|مصرف|درخواست|总计|总额|用量|多少|花费|概览/iu,
  ],
];

export function selectManagerTool(question: string, range: { from: string; to: string }): Tool {
  const parsed = managerQuestion.safeParse(question);
  const invalid = () =>
    new TRPCError({ code: 'BAD_REQUEST', message: 'MANAGER_QUESTION_UNSUPPORTED' });
  if (!parsed.success) throw invalid();
  const text = parsed.data
    .normalize('NFKC')
    .replaceAll(/[يى]/g, 'ی')
    .replaceAll('ك', 'ک')
    .replaceAll(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 1776))
    .replaceAll(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632));
  const dates = text.match(/\d{4}[-/]\d\d[-/]\d\d/g)?.map((value) => value.replaceAll('/', '-'));
  if (
    dates &&
    dates.join(' ') !== [range.from, range.to].join(' ') &&
    !(range.from === range.to && dates.length === 1 && dates[0] === range.from)
  )
    throw invalid();
  const intent = intents.find(([, pattern]) => pattern.test(text));
  if (!intent) throw invalid();
  return intent[0];
}

const response = z
  .object({
    tool: managerTool,
    citation: z.string().regex(/^[0-9a-f]{64}$/),
    // No free-form model text, URLs, amounts, identities, or scope filters.
    narrative: z.enum(['period', 'coverage', 'review']),
    tokens: z.number().int().positive().safe(),
    microUsd: z.number().int().nonnegative().safe(),
  })
  .strict();
export type ManagerNarrative = z.infer<typeof response>['narrative'];
export interface ManagerReservation {
  microUsd: number;
  tokens: number;
}
export interface ManagerPlatformAdapter {
  approved: boolean;
  billing: 'platform';
  ceiling: ManagerReservation;
  generate: (context: { tool: Tool; citation: string; signal: AbortSignal }) => Promise<unknown>;
}

// No provider client is installed. A provider would require separate review
// and a server-side binding. A request cannot configure an adapter.
export const disabledManagerAdapter: ManagerPlatformAdapter = {
  approved: false,
  billing: 'platform',
  ceiling: { tokens: 0, microUsd: 0 },
  generate: async () => {
    throw new Error('MANAGER_ADAPTER_DISABLED');
  },
};

export function managerReservation(
  adapter: ManagerPlatformAdapter,
  limits: { maxTokens: number; dailyTokens: number; dailyMicroUsd: number },
  used: ManagerReservation,
): ManagerReservation | undefined {
  const { tokens, microUsd } = adapter.ceiling;
  if (!adapter.approved || adapter.billing !== 'platform') return;
  if (
    ![tokens, microUsd, ...Object.values(limits)].every((n) => Number.isSafeInteger(n) && n > 0) ||
    ![used.tokens, used.microUsd].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    return;
  if (
    tokens > limits.maxTokens ||
    tokens > limits.dailyTokens - used.tokens ||
    microUsd > limits.dailyMicroUsd - used.microUsd
  )
    return;
  return { tokens, microUsd };
}

export async function managerNarrative(
  adapter: ManagerPlatformAdapter,
  reservation: ManagerReservation | undefined,
  tool: Tool,
  citation: string,
): Promise<ManagerNarrative | null> {
  if (!reservation || !adapter.approved || adapter.billing !== 'platform') return null;
  const signal = AbortSignal.timeout(5000);
  try {
    const output = await Promise.race([
      adapter.generate({ tool, citation, signal }),
      new Promise<null>((resolve) =>
        signal.addEventListener('abort', () => resolve(null), { once: true }),
      ),
    ]);
    const parsed = response.safeParse(output);
    if (
      !parsed.success ||
      parsed.data.tool !== tool ||
      parsed.data.citation !== citation ||
      parsed.data.tokens > reservation.tokens ||
      parsed.data.microUsd > reservation.microUsd
    )
      return null;
    return parsed.data.narrative;
  } catch {
    // Never log provider output. The authorized report remains available.
    return null;
  }
}
