import type { ModelRuntimeHooks } from '@lobechat/model-runtime';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { HoldOperation } from '@/database/models/aicoUsageLedger';
import { readAuthorization } from '@/database/models/organization/attribution';
import { orgUsageEvents } from '@/database/schemas/aicoOrganization';
import type { LobeChatDatabase } from '@/database/type';

import type { ManagedExecutionContext } from '../managedPolicy';

// The provider owns the balance here. An attempt is evidence of activity only.
// Never turn a token estimate or an aggregate provider delta into a per-call debit.
export function createProviderUsageHooks(
  db: LobeChatDatabase,
  context: ManagedExecutionContext,
  videoTaskId?: string,
): ModelRuntimeHooks | undefined {
  if (context.billing.source !== 'organization') return;
  const { orgId, orgMemberId, budgetId, userId, modelId: requestedModelId } = context;
  if (!orgId || !orgMemberId || !budgetId || orgId !== context.billing.organizationId)
    throw new Error('INVALID_BILLING_SUBJECT');
  const subject = { orgId, orgMemberId, budgetId, userId, type: 'budget' } as const;
  const pending = new WeakMap<object, string>();
  const begin = async (operation: HoldOperation, payload: { model: string }) => {
    const operationId =
      operation === 'video' && videoTaskId ? 'video:' + videoTaskId : crypto.randomUUID();
    await db.transaction(async (tx) => {
      const snapshot = await readAuthorization(tx, {
        subject,
        billingSource: 'organization',
        operation,
        modelId: payload.model,
        requestedModelId,
      });
      if (!snapshot) throw new Error('INVALID_BILLING_SUBJECT');
      await tx
        .insert(orgUsageEvents)
        .values({ ...snapshot, orgId, orgMemberId, operationId, budgetId, mode: 'off' });
    });
    pending.set(payload, operationId);
  };
  const finish = async (
    payload: object,
    failed: boolean | 'submitted',
    resolvedModelId?: string,
  ) => {
    const operationId = pending.get(payload);
    if (!operationId) return;
    pending.delete(payload);
    try {
      await db
        .update(orgUsageEvents)
        .set({
          completedAt: failed === 'submitted' ? null : sql`clock_timestamp()`,
          outcome: failed === 'submitted' ? 'submitted' : failed ? 'failed' : 'completed',
          resolvedModelId: resolvedModelId ?? null,
        })
        .where(
          and(
            eq(orgUsageEvents.operationId, operationId),
            eq(orgUsageEvents.orgId, orgId),
            isNull(orgUsageEvents.completedAt),
          ),
        );
    } catch {
      // Once the provider ran, never retry a billable call for analytics.
      console.warn('[org-usage] Provider completion unavailable');
    }
  };
  return {
    beforeChat: async (payload) => begin('chat', payload),
    beforeCreateImage: async (payload) => begin('image', payload),
    beforeCreateVideo: async (payload) => begin('video', payload),
    beforeEmbeddings: async (payload) => begin('embeddings', payload),
    beforeGenerateObject: async (payload) => begin('object', payload),
    beforeTextToSpeech: async (payload) => begin('tts', payload),
    beforeTranscribe: async (payload) => begin('transcribe', payload),
    onMediaResponse: async (payload, outcome) =>
      finish(payload, outcome === 'submitted' ? 'submitted' : outcome === 'failed'),
    onChatError: async (_, { payload }) => finish(payload, true),
    onChatStreamError: async (_, { payload }) => finish(payload, true),
    onChatFinal: async (data, { payload }) =>
      finish(payload, Boolean(data.error), data.resolvedModel),
    onEmbeddingsComplete: async (data, { payload }) => finish(payload, !data.success),
    onEmbeddingsError: async (_, { payload }) => finish(payload, true),
    onGenerateObjectComplete: async (data, { payload }) => finish(payload, !data.success),
    onGenerateObjectError: async (_, { payload }) => finish(payload, true),
    onTextToSpeechError: async (_, { payload }) => finish(payload, true),
    onTextToSpeechFinal: async (_, { payload }) => finish(payload, false),
    onTranscribeError: async (_, { payload }) => finish(payload, true),
    onTranscribeFinal: async (_, { payload }) => finish(payload, false),
  };
}
