import { walletTokensFromMicroUsd } from '@lobechat/business-const';
import { TRPCError } from '@trpc/server';
import { and, eq, isNull, sql } from 'drizzle-orm';

import {
  memberBudgets,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
} from '@/database/schemas/aicoOrganization';
import type { LobeChatDatabase } from '@/database/type';

import { isLedgerAuthoritative } from '../aico/ledger/state';

// One statement binds the current principal to the active organization, spending
// team and grant. No manager or platform-admin shortcut is valid for self access.
export async function readOwnQuota(db: LobeChatDatabase, userId: string, orgId: string) {
  const useHolds = await isLedgerAuthoritative(db);
  const [row] = await db
    .select({
      analysis: sql<string>`coalesce((select json_agg(line order by line.day desc) from (
        select f.day::text AS day, sum(f.micro)::text AS micro
        from org_analysis_fees f
        where f.org_id=${organizations.id} and f.member_id=${organizationMembers.id}
          and f.generation=${organizationMembers.membershipGeneration}
          and f.budget_id=${memberBudgets.id} and f.epoch=${memberBudgets.ledgerEpoch}
          and f.log_id is not null
        group by f.day
      ) line),'[]'::json)::text`,
      orgName: organizations.name,
      teamName: organizationTeams.name,
      isActive: memberBudgets.isActive,
      status: memberBudgets.renewalStatus,
      renewal: memberBudgets.nextRenewalAt,
      updatedAt: memberBudgets.updatedAt,
      limit: sql<string>`(CASE WHEN ${memberBudgets.periodAmountMicroUsd} > 0 THEN ${memberBudgets.periodAmountMicroUsd} ELSE greatest(0, ${memberBudgets.reservedMicroUsd} - coalesce(${memberBudgets.pendingPeriodAmountMicroUsd},0)) END)::text`,
      settled: sql<string>`greatest(0,${memberBudgets.settledUsageMicroUsd})::text`,
      held: sql<string>`greatest(0,${memberBudgets.heldMicroUsd})::text`,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.orgId))
    .leftJoin(
      organizationTeamMembers,
      eq(organizationTeamMembers.orgMemberId, organizationMembers.id),
    )
    .leftJoin(
      organizationTeams,
      and(
        eq(organizationTeams.id, organizationTeamMembers.teamId),
        eq(organizationTeams.orgId, organizations.id),
        isNull(organizationTeams.archivedAt),
      ),
    )
    .leftJoin(
      memberBudgets,
      and(
        eq(memberBudgets.orgId, organizations.id),
        eq(memberBudgets.orgMemberId, organizationMembers.id),
      ),
    )
    .where(
      and(
        eq(organizations.id, orgId),
        eq(organizations.status, 'active'),
        eq(organizationMembers.userId, userId),
        eq(organizationMembers.status, 'active'),
      ),
    );
  if (!row) throw new TRPCError({ code: 'FORBIDDEN', message: 'ORG_MEMBERSHIP_REQUIRED' });
  const limit = BigInt(row.limit);
  const left = limit - BigInt(row.settled) - (useHolds ? BigInt(row.held) : 0n);
  const available = row.isActive && row.status === 'active' && left > 0n ? left : 0n;
  return {
    analysis: (JSON.parse(row.analysis ?? '[]') as { day: string; micro: string }[]).map(
      ({ day, micro }) => ({
        day,
        micro,
        pi: walletTokensFromMicroUsd(BigInt(micro)),
      }),
    ),
    orgName: row.orgName,
    teamName: row.teamName,
    renewal: row.renewal?.toISOString() ?? null,
    updatedAt: row.updatedAt?.toISOString() ?? null,
    status: row.status,
    percent: limit > 0n ? Number((available * 10000n) / limit) / 100 : 0,
    remainingMicroUsd: available.toString(),
    remainingPi: walletTokensFromMicroUsd(available),
    estimated: !useHolds,
  };
}
