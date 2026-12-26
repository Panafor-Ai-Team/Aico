import { isDefaultAutoImageModelId, OPENROUTER_AUTO_MODEL_ID } from '@lobechat/business-const';
import { and, eq, isNull, sql } from 'drizzle-orm';

import {
  memberBudgets,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
  orgUsageEvents,
  type UsageHoldItem,
} from '../../schemas/aicoOrganization';
import type { Transaction } from '../../type';
import type { HoldSubject, PlaceHoldParams } from '../aicoUsageLedger';

function localDay(date: Date, zone: string | null) {
  if (!zone) return null;
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(date);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export async function readAuthorization(
  tx: Transaction,
  params: Pick<
    PlaceHoldParams,
    'subject' | 'modelId' | 'requestedModelId' | 'billingSource' | 'operation' | 'orgAssistant'
  >,
) {
  const { subject } = params;
  if (subject.type === 'wallet' || subject.type === 'panayar') {
    if (params.orgAssistant) throw new Error('INVALID_BILLING_SUBJECT');
    if (subject.type === 'wallet' && params.billingSource !== 'personal')
      throw new Error('INVALID_BILLING_SUBJECT');
    if (subject.type === 'panayar' && params.billingSource !== 'panayar')
      throw new Error('INVALID_BILLING_SUBJECT');
    return null;
  }
  if (params.billingSource !== 'organization') throw new Error('INVALID_BILLING_SUBJECT');
  const [row] = await tx
    .select({
      at: sql<string>`statement_timestamp()`,
      teamId: organizationTeams.id,
      teamName: organizationTeams.name,
      memberGeneration: organizationMembers.membershipGeneration,
      budgetEpoch: memberBudgets.ledgerEpoch,
      zone: organizations.reportingTimeZone,
      version: organizations.reportingTimeZoneVersion,
    })
    .from(memberBudgets)
    .innerJoin(
      organizationMembers,
      and(
        eq(organizationMembers.id, memberBudgets.orgMemberId),
        eq(organizationMembers.orgId, memberBudgets.orgId),
      ),
    )
    .innerJoin(organizations, eq(organizations.id, memberBudgets.orgId))
    .leftJoin(
      organizationTeamMembers,
      eq(organizationTeamMembers.orgMemberId, organizationMembers.id),
    )
    .leftJoin(
      organizationTeams,
      and(
        eq(organizationTeams.id, organizationTeamMembers.teamId),
        eq(organizationTeams.orgId, memberBudgets.orgId),
        isNull(organizationTeams.archivedAt),
      ),
    )
    .where(
      and(
        eq(memberBudgets.id, subject.budgetId),
        eq(memberBudgets.isActive, true),
        eq(memberBudgets.renewalStatus, 'active'),
        eq(memberBudgets.orgId, subject.orgId),
        eq(memberBudgets.orgMemberId, subject.orgMemberId),
        eq(organizationMembers.userId, subject.userId),
        eq(organizationMembers.status, 'active'),
        eq(organizations.status, 'active'),
      ),
    );
  if (!row) throw new Error('INVALID_BILLING_SUBJECT');
  const assistant = params.orgAssistant;
  if (assistant) {
    if (
      params.operation !== 'chat' ||
      (params.requestedModelId ?? params.modelId) !== assistant.model ||
      params.modelId !== assistant.model ||
      assistant.memberId !== subject.orgMemberId ||
      assistant.orgId !== subject.orgId ||
      assistant.generation !== row.memberGeneration
    )
      throw new Error('ASSISTANT_UNAVAILABLE');
    const { ensureAssistantAuthorization } = await import('./assistants');
    await ensureAssistantAuthorization(tx, subject.userId, assistant);
  }
  const authorizedAt = new Date(row.at);
  const requestedModelId = params.requestedModelId ?? params.modelId;
  const reportingZone = row.zone || 'Asia/Tehran';
  const reportingTimeZoneVersion = row.version ?? 1;
  return {
    ...(assistant
      ? {
          assistantId: assistant.id,
          assistantVersion: assistant.version,
          workCategory: assistant.category,
        }
      : {}),
    authorizedAt,
    operation: params.operation,
    requestedModelId,
    autoSelected:
      requestedModelId === OPENROUTER_AUTO_MODEL_ID || isDefaultAutoImageModelId(requestedModelId),
    teamId: row.teamId,
    teamName: row.teamName,
    memberGeneration: row.memberGeneration,
    budgetEpoch: row.budgetEpoch,
    reportingDate: localDay(authorizedAt, reportingZone),
    reportingTimeZoneVersion,
  };
}

export async function recordAuthorization(
  tx: Transaction,
  holdId: string,
  subject: HoldSubject,
  snapshot: NonNullable<Awaited<ReturnType<typeof readAuthorization>>>,
  mode: 'shadow' | 'enforce',
  videoTaskId?: string,
) {
  if (subject.type !== 'budget') throw new Error('INVALID_BILLING_SUBJECT');
  await tx.insert(orgUsageEvents).values({
    operationId:
      videoTaskId && snapshot.operation === 'video' ? 'video:' + videoTaskId : 'hold:' + holdId,
    holdId,
    mode,
    orgId: subject.orgId,
    orgMemberId: subject.orgMemberId,
    ...snapshot,
    budgetId: subject.budgetId,
  });
}

export const settlementAttribution = (hold: UsageHoldItem) => ({
  authorizedAt: hold.authorizedAt,
  reportingDate: hold.reportingDate,
  reportingTimeZoneVersion: hold.reportingTimeZoneVersion,
  budgetId: hold.budgetId,
  budgetEpoch: hold.budgetEpoch,
  teamId: hold.teamId,
  teamName: hold.teamName,
  memberGeneration: hold.memberGeneration,
  assistantId: hold.assistantId,
  assistantVersion: hold.assistantVersion,
  workCategory: hold.workCategory,
  requestedModelId: hold.requestedModelId,
  autoSelected: hold.autoSelected,
});
