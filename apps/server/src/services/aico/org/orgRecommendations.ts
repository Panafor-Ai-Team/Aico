import { sql } from 'drizzle-orm';

import type { Transaction } from '@/database/type';

import type { ReportAccess } from './orgReportingService';

interface Cycle {
  epoch: number;
  funded: string;
  period: string;
  requests: number;
  spent: string;
  valid: boolean;
}

export function recommendBudget(cycles: Cycle[]): 'learning' | 'stable' | 'reclaim' | 'increase' {
  if (
    cycles.length !== 3 ||
    !cycles.every(
      (row, i) =>
        row.valid &&
        row.epoch === cycles[0].epoch - i &&
        row.period === cycles[0].period &&
        row.funded === cycles[0].funded &&
        BigInt(row.funded) > 0n &&
        BigInt(row.spent) >= 0n &&
        BigInt(row.spent) <= BigInt(row.funded),
    )
  )
    return 'learning';
  // V1 uses ledger evidence only. Do not infer work quality, complexity or
  // intent from amounts, model choices or incomplete classification coverage.
  if (cycles.every((row) => row.requests === 0 && BigInt(row.spent) * 4n <= BigInt(row.funded)))
    return 'reclaim';
  if (
    cycles.every((row) => row.requests > 0 && BigInt(row.spent) * 100n >= BigInt(row.funded) * 95n)
  )
    return 'increase';
  return 'stable';
}

export async function readRecommendations(tx: Transaction, access: ReportAccess, cursor?: string) {
  const { orgId, memberId, teamIds, actor } = access;
  // Restrict the cohort before reading closed history. No recommendations
  // after a transfer until all three cycles fall inside the new assignment.
  const rows = await tx.execute<
    Cycle & Record<string, unknown> & { memberId: string; teamId: string; name: string | null }
  >(sql`
  WITH candidates AS (
   SELECT m.id AS member_id,m.membership_generation AS generation,t.id AS team_id,
     link.created_at AS assigned_at,m.joined_at,u.full_name AS name,b.id AS budget_id,b.ledger_epoch,
     b.period,b.current_period_start AS current_start
   FROM organization_members m
   JOIN users u ON u.id=m.user_id
   JOIN organization_team_members link ON link.org_member_id=m.id
   JOIN organization_teams t ON t.id=link.team_id AND t.org_id=m.org_id AND t.archived_at IS NULL
   JOIN member_budgets b ON b.org_member_id=m.id AND b.org_id=m.org_id AND b.is_active AND b.renewal_status='active'
   WHERE m.org_id=${orgId} AND m.status='active' AND m.id<>${actor.id} AND b.period IN ('daily','weekly','monthly')
    ${
      teamIds.length
        ? sql`AND t.id IN (${sql.join(
            teamIds.map((t) => sql`${t}`),
            sql`,`,
          )})`
        : sql``
    }
    ${memberId ? sql`AND m.id=${memberId}` : sql``}
    ${cursor ? sql`AND m.id>${cursor}` : sql``}
    ${
      actor.manager
        ? sql``
        : sql`AND m.role='member' AND NOT EXISTS (
      SELECT 1 FROM organization_team_admins a WHERE a.org_id=m.org_id AND a.org_member_id=m.id
      AND a.generation=m.membership_generation AND a.revoked_at IS NULL)`
    }
    ORDER BY m.id LIMIT 51
  )
  SELECT m.member_id AS "memberId",m.team_id AS "teamId",m.name,m.period,
   c.epoch,c.spent_micro_usd::text AS spent,c.funded_micro_usd::text AS funded,c.request_count AS requests,
   (c.close_reason='renewal' AND c.period=m.period AND c.starts_at>=m.assigned_at AND c.ends_at>c.starts_at
    AND c.starts_at>=m.joined_at AND c.closed_at BETWEEN c.ends_at AND now()
    AND c.ends_at=lag(c.starts_at,1,m.current_start) OVER (PARTITION BY m.member_id ORDER BY c.epoch DESC)
    -- Provider-clamped refunds can expose usage missing from the local ledger.
    AND c.held_micro_usd=0 AND c.refund_micro_usd=c.funded_micro_usd-c.spent_micro_usd
    AND c.spent_micro_usd=coalesce(sum(l.cost_micro_usd),0) AND count(e.operation_id)=count(l.id)
    AND CASE WHEN count(e.operation_id)=0 THEN
      -- A NULL-extended join row is neither a charge nor evidence of inactivity.
      c.spent_micro_usd=0 AND c.request_count=0
      AND NOT EXISTS (
        SELECT 1 FROM usage_holds h WHERE h.org_id=c.org_id AND h.org_member_id=c.org_member_id
        AND h.billing_source='organization' AND (
          (h.budget_id=c.budget_id AND h.budget_epoch=c.epoch) OR
          (coalesce(h.authorized_at,h.created_at)>=c.starts_at AND coalesce(h.authorized_at,h.created_at)<c.ends_at)))
      AND NOT EXISTS (
        SELECT 1 FROM usage_logs u WHERE u.org_id=c.org_id AND u.org_member_id=c.org_member_id
        AND u.billing_source='organization' AND (
          (u.budget_id=c.budget_id AND u.budget_epoch=c.epoch) OR
          (coalesce(u.authorized_at,u.created_at)>=c.starts_at AND coalesce(u.authorized_at,u.created_at)<c.ends_at)))
    ELSE bool_and((e.team_id=m.team_id AND e.member_generation=m.generation
      AND e.authorized_at>=c.starts_at AND e.authorized_at<c.ends_at
      AND e.completed_at BETWEEN e.authorized_at AND c.closed_at) IS TRUE)
    END
   ) AS valid
  FROM candidates m
  LEFT JOIN member_budget_cycles c ON c.org_id=${orgId} AND c.budget_id=m.budget_id AND c.org_member_id=m.member_id
   AND c.generation=m.generation AND c.epoch BETWEEN m.ledger_epoch-3 AND m.ledger_epoch-1
  LEFT JOIN org_usage_events e ON e.org_id=c.org_id AND e.org_member_id=c.org_member_id AND e.budget_id=c.budget_id AND e.budget_epoch=c.epoch
  LEFT JOIN usage_logs l ON e.mode='enforce' AND l.id=e.usage_log_id AND l.hold_id=e.hold_id AND l.billing_source='organization'
   AND l.org_id=e.org_id AND l.org_member_id=e.org_member_id AND l.member_generation=e.member_generation
   AND l.team_id=e.team_id AND l.authorized_at=e.authorized_at
   AND l.budget_id=e.budget_id AND l.budget_epoch=e.budget_epoch AND l.settlement_status='synchronized'
  GROUP BY m.member_id,m.team_id,m.name,m.period,m.assigned_at,m.joined_at,m.current_start,m.generation,c.id
  ORDER BY m.member_id,c.epoch DESC
 `);
  const byMember = new Map<string, typeof rows.rows>();
  for (const row of rows.rows) {
    const group = byMember.get(row.memberId) ?? [];
    group.push(row);
    byMember.set(row.memberId, group);
  }
  const members = [...byMember.values()].slice(0, 50).map((group) => ({
    memberId: group[0].memberId,
    teamId: group[0].teamId,
    name: group[0].name,
    period: group[0].period,
    decision: recommendBudget(group),
  }));
  return { members, next: byMember.size > 50 ? members.at(-1)?.memberId : null, version: 1 };
}
