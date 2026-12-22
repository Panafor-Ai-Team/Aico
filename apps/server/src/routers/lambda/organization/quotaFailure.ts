import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import {
  memberBudgets as budgets,
  organizationMembers as members,
  organizations,
  organizationTeamMembers as links,
  organizationTeams as teams,
} from '@/database/schemas/aicoOrganization';
import { currentCycleLimitMicroUsd, isProductBudgetPeriod } from '@/database/utils/aicoMoney';
import { aicoEnv } from '@/envs/aico';
import { isLedgerAuthoritative, isLedgerPaused } from '@/server/services/aico/ledger/state';
import { matchesQuotaFailure } from '@/server/services/aico/org/quotaFailure';

import { orgProcedure } from './procedure';

export const quotaFailureProcedures = {
  // Use POST so the opaque reference never appears in request URLs. The
  // caller supplies no organization, user, member, or budget identifiers.
  resolveQuotaFailure: orgProcedure
    .input(
      z
        .object({
          code: z.enum(['MEMBER_BUDGET_UNFUNDED', 'MEMBER_BUDGET_NOT_ALLOCATED']),
          nonce: z.string().uuid(),
          proof: z.string().regex(/^[\w-]{43}$/),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const { serverDB: db, userId } = ctx;
      if (
        !aicoEnv.AICO_ORG_WORKSPACE ||
        !(await isLedgerAuthoritative(db)) ||
        (await isLedgerPaused(db))
      )
        return null;
      const [row] = await db
        .select({
          orgId: members.orgId,
          memberId: members.id,
          generation: members.membershipGeneration,
          budget: budgets,
        })
        .from(members)
        .innerJoin(
          organizations,
          and(eq(organizations.id, members.orgId), eq(organizations.status, 'active')),
        )
        .innerJoin(links, eq(links.orgMemberId, members.id))
        .innerJoin(
          teams,
          and(eq(teams.id, links.teamId), eq(teams.orgId, members.orgId), isNull(teams.archivedAt)),
        )
        .leftJoin(
          budgets,
          and(eq(budgets.orgId, members.orgId), eq(budgets.orgMemberId, members.id)),
        )
        .where(and(eq(members.userId, userId), eq(members.status, 'active')));
      if (!row || !matchesQuotaFailure({ ...row, userId }, input)) return null;
      const { orgId, memberId, generation, budget: b } = row;
      const verified = {
        orgId,
        memberId,
        generation,
        status: b?.renewalStatus ?? null,
        code: input.code,
        source: 'organization' as const,
      };
      if (!b) return { ...verified, amount: 0, base: 0, exhausted: false };
      if (
        !b.isActive ||
        b.renewalStatus !== 'active' ||
        !isProductBudgetPeriod(b.period) ||
        b.baseAmountMicroUsd === null ||
        !b.currentPeriodEnd ||
        b.currentPeriodEnd.getTime() <= Date.now()
      )
        return null;
      const amount = currentCycleLimitMicroUsd(b);
      return {
        ...verified,
        amount,
        base: b.baseAmountMicroUsd,
        exhausted: b.heldMicroUsd === 0 && b.settledUsageMicroUsd >= amount,
      };
    }),
};
