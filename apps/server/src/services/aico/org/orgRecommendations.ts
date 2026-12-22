import { sql } from 'drizzle-orm';

import type { Transaction } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import {
  classificationVersion,
  classifiedTurnPattern,
  type ReportAccess,
} from './orgReportingService';
import { classificationCategory } from './usageClassifierService';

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
  // Individual advice uses ledger evidence only. Do not infer work quality, complexity or
  // intent from amounts, model choices or incomplete classification coverage.
  if (cycles.every((row) => row.requests === 0 && BigInt(row.spent) * 4n <= BigInt(row.funded)))
    return 'reclaim';
  if (
    cycles.every((row) => row.requests > 0 && BigInt(row.spent) * 100n >= BigInt(row.funded) * 95n)
  )
    return 'increase';
  return 'stable';
}

// V2 adds only team-level suggestions. Individual recommendations and their
// ordering must be identical with classification on and off. Team guidance
// never changes an allocation or identifies members behind an aggregate.
const ruleVersion = 2;
const teamRule = {
  // Billed USD 5 per million measured tokens. model_multiplier_bp is a
  // coefficient correction fixed at 10,000 and cannot identify expensive use.
  expensiveMicroUsdPerToken: 5,
  minMembers: 3,
  minRequests: 5,
  spendSharePercent: 50,
};

type Signal = 'reviewGeneral' | 'optimizeManual';
type TeamCycle = {
  category: string;
  cost: string;
  exhausted: boolean;
  offset: number;
  signal: Signal;
  total: string;
};

export function teamSuggestion(cycles: TeamCycle[]): Signal | null {
  // Full coverage is required by the query below. Review general spending
  // before model choice, and require the same pattern in all three cycles.
  for (const signal of ['reviewGeneral', 'optimizeManual'] as const) {
    const qualifying = new Map<string, Set<number>>();
    for (const row of cycles) {
      if (row.signal !== signal || row.category === 'learning' || row.category === 'unknown')
        continue;
      if (signal === 'reviewGeneral' && !row.exhausted) continue;
      if (
        BigInt(row.total) <= 0n ||
        BigInt(row.cost) * 100n < BigInt(row.total) * BigInt(teamRule.spendSharePercent)
      )
        continue;
      const offsets = qualifying.get(row.category) ?? new Set<number>();
      offsets.add(row.offset);
      qualifying.set(row.category, offsets);
      if ([1, 2, 3].every((n) => offsets.has(n))) return signal;
    }
  }
  return null;
}

// Use a fixed whole-team cohort, independent of cursor, actor and the
// paginated financial list. Never evaluate a member or arbitrary union of
// teams. Any unsafe day/category/subgroup, including a residual, suppresses
// the whole signal. Do not expose counts, names or the reason for suppression.
async function readTeamSuggestion(tx: Transaction, access: ReportAccess) {
  const { orgId, teamIds, memberId, zoneVersion, zone } = access;
  if (
    memberId ||
    teamIds.length !== 1 ||
    !aicoEnv.AICO_ORG_CLASSIFIER_ENABLED ||
    !aicoEnv.AICO_ORG_CLASSIFIER_MODEL_ENABLED
  )
    return null;
  const teamId = teamIds[0];
  const categories = sql.join(
    classificationCategory.options.filter((c) => c !== 'unknown').map((c) => sql`${c}`),
    sql`,`,
  );
  const result = await tx.execute<TeamCycle & Record<string, unknown>>(sql`
  WITH cohort AS (
    SELECT m.id AS member, m.user_id, m.membership_generation AS generation,
     link.created_at AS assigned, m.joined_at, b.id AS budget, b.ledger_epoch,
     b.period, b.current_period_start AS current_start
    FROM organization_members m
    JOIN organization_team_members link ON link.org_member_id=m.id AND link.team_id=${teamId}
    JOIN organization_teams t ON t.id=link.team_id AND t.org_id=m.org_id AND t.archived_at IS NULL
    JOIN member_budgets b ON b.org_member_id=m.id AND b.org_id=m.org_id
    WHERE m.org_id=${orgId} AND m.status='active' AND b.is_active AND b.renewal_status='active'
     AND b.period IN ('daily','weekly','monthly')
  ), cycles AS (
    SELECT m.*, c.epoch, c.starts_at, c.ends_at, c.closed_at, c.funded_micro_usd AS funded,
      c.spent_micro_usd AS spent, m.ledger_epoch-c.epoch AS age,
      (c.close_reason='renewal' AND c.held_micro_usd=0 AND c.period=m.period
        AND c.funded_micro_usd>0 AND c.spent_micro_usd>0 AND c.spent_micro_usd<=c.funded_micro_usd
        AND c.refund_micro_usd=c.funded_micro_usd-c.spent_micro_usd
        AND c.starts_at>=m.assigned AND c.starts_at>=m.joined_at AND c.ends_at>c.starts_at AND c.closed_at BETWEEN c.ends_at AND now()
        AND c.ends_at=lag(c.starts_at,1,m.current_start) OVER (PARTITION BY m.member ORDER BY c.epoch DESC)
      ) IS TRUE AS valid
    FROM cohort m
    LEFT JOIN member_budget_cycles c ON c.org_id=${orgId} AND c.org_member_id=m.member AND c.generation=m.generation
      AND c.budget_id=m.budget AND c.epoch BETWEEN m.ledger_epoch-3 AND m.ledger_epoch-1
  ), comparable AS (
    SELECT member FROM cycles GROUP BY member
    HAVING count(epoch)=3 AND min(funded)=max(funded) AND bool_and(valid)
  ), evidence AS (
    SELECT c.member,c.age,c.funded,c.spent,e.operation_id,e.reporting_date AS day,p.category,p.window_key,
      l.cost_micro_usd AS cost,
      CASE WHEN p.category='general' THEN 'reviewGeneral'
           WHEN p.category<>'learning' AND p.complexity='low' AND e.auto_selected IS FALSE
                AND l.total_tokens>0 AND h.total_tokens=l.total_tokens
                AND l.cost_micro_usd>=l.total_tokens::bigint*${teamRule.expensiveMicroUsdPerToken} THEN 'optimizeManual'
           ELSE 'other' END AS signal,
      (e.mode='enforce' AND e.operation='chat' AND e.outcome='usage' AND e.assistant_id IS NULL
       AND e.team_id=${teamId} AND e.member_generation=c.generation
       AND e.authorized_at>=c.starts_at AND e.authorized_at<c.ends_at AND e.completed_at BETWEEN e.authorized_at AND c.closed_at
       AND e.reporting_time_zone_version=${zoneVersion} AND e.reporting_date=(e.authorized_at AT TIME ZONE ${zone})::date
       AND e.reporting_date<(now() AT TIME ZONE ${zone})::date AND e.operation_id='hold:'||h.id
       AND h.mode='enforce' AND h.operation='chat' AND h.billing_source='organization' AND h.subject_type='budget'
       AND h.org_id=e.org_id AND h.org_member_id=c.member AND h.user_id=c.user_id AND h.member_generation=c.generation
       AND h.budget_id=c.budget AND h.budget_epoch=c.epoch AND h.authorized_at=e.authorized_at AND h.team_id=e.team_id
       AND h.reporting_date=e.reporting_date AND h.reporting_time_zone_version=e.reporting_time_zone_version
       AND h.status='settled' AND h.settle_reason='usage' AND h.charged_micro_usd=l.cost_micro_usd AND h.auto_selected=e.auto_selected
       AND l.billing_source='organization' AND l.hold_id=h.id AND l.settlement_status='synchronized' AND l.cost_micro_usd>0
       AND l.org_id=e.org_id AND l.org_member_id=c.member AND l.user_id=c.user_id AND l.member_generation=c.generation
       AND l.budget_id=c.budget AND l.budget_epoch=c.epoch AND l.authorized_at=e.authorized_at AND l.team_id=e.team_id
       AND l.reporting_date=e.reporting_date AND l.reporting_time_zone_version=e.reporting_time_zone_version
       AND l.auto_selected=e.auto_selected AND l.assistant_id IS NULL AND h.assistant_id IS NULL
       AND p.source='model' AND p.category IN (${categories}) AND p.confidence_bp>0 AND length(p.window_key)=72 AND p.window_key ~ ${classifiedTurnPattern}
      ) IS TRUE AS verified
    FROM cycles c
    LEFT JOIN org_usage_events e ON e.org_id=${orgId} AND e.org_member_id=c.member AND e.budget_id=c.budget AND e.budget_epoch=c.epoch
    LEFT JOIN usage_holds h ON h.id=e.hold_id
    LEFT JOIN usage_logs l ON l.id=e.usage_log_id
    LEFT JOIN org_usage_classifications p ON p.org_id=e.org_id AND p.operation_id=e.operation_id AND p.version=${classificationVersion}
  ), cells AS (
    SELECT age,day,category,signal,count(DISTINCT member) AS people,count(DISTINCT window_key) AS samples,
        sum(cost) AS cost,bool_and(spent=funded) AS exhausted
    FROM evidence GROUP BY age,day,category,signal
  ), amounts AS (
    SELECT age,category,signal,sum(cost) AS cost FROM cells GROUP BY age,category,signal
  ), totals AS (
    SELECT age,sum(cost) AS total,bool_and(exhausted) AS exhausted FROM cells GROUP BY age
  )
  SELECT age AS "offset",category,signal,cost::text,total::text,exhausted
  FROM amounts JOIN totals USING(age)
  WHERE signal<>'other'
    AND (SELECT count(*) FROM cohort)=(SELECT count(*) FROM comparable)
    AND (SELECT count(distinct period) FROM cohort)=1
    AND NOT EXISTS (SELECT 1 FROM cycles GROUP BY age HAVING
      count(DISTINCT (starts_at AT TIME ZONE ${zone})::date)<>1
      OR count(DISTINCT (ends_at AT TIME ZONE ${zone})::date)<>1)
    -- Do not infer a category from a subset of a team's reporting days.
    -- This also withholds guidance after a transfer out of the current cohort.
    AND NOT EXISTS (
      SELECT 1 FROM org_usage_events e
      WHERE e.org_id=${orgId} AND e.team_id=${teamId}
        AND e.reporting_date BETWEEN (SELECT (min(starts_at) AT TIME ZONE ${zone})::date FROM cycles)
          AND (SELECT ((max(ends_at)-interval '1 microsecond') AT TIME ZONE ${zone})::date FROM cycles)
        AND NOT EXISTS (SELECT 1 FROM evidence ev WHERE ev.operation_id=e.operation_id))
    -- Orphaned, pending or cross-mode work invalidates a cycle, even if
    -- the charges that do resolve happen to add up to the closed amount.
    AND NOT EXISTS (
      SELECT 1 FROM cycles c JOIN usage_holds h ON h.org_id=${orgId} AND h.org_member_id=c.member
        AND h.billing_source='organization' AND (
        (h.budget_id=c.budget AND h.budget_epoch=c.epoch) OR
        (coalesce(h.authorized_at,h.created_at)>=c.starts_at AND coalesce(h.authorized_at,h.created_at)<c.ends_at))
      LEFT JOIN org_usage_events e ON e.hold_id=h.id AND e.org_id=h.org_id AND e.org_member_id=c.member
        AND e.budget_id=c.budget AND e.budget_epoch=c.epoch
      WHERE e.operation_id IS NULL)
    AND NOT EXISTS (
      SELECT 1 FROM cycles c JOIN usage_logs l ON l.org_id=${orgId} AND l.org_member_id=c.member
        AND l.billing_source='organization' AND (
        (l.budget_id=c.budget AND l.budget_epoch=c.epoch) OR
        (coalesce(l.authorized_at,l.created_at)>=c.starts_at AND coalesce(l.authorized_at,l.created_at)<c.ends_at))
      LEFT JOIN org_usage_events e ON e.usage_log_id=l.id AND e.org_id=l.org_id AND e.org_member_id=c.member
        AND e.budget_id=c.budget AND e.budget_epoch=c.epoch
      WHERE e.operation_id IS NULL)
    AND NOT EXISTS (SELECT 1 FROM evidence GROUP BY member,age HAVING NOT bool_and(verified) OR sum(cost)<>max(spent))
    AND NOT EXISTS (SELECT 1 FROM cells WHERE people<${teamRule.minMembers} OR samples<${teamRule.minRequests})
  `);
  return teamSuggestion(result.rows);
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
  return {
    members,
    next: byMember.size > 50 ? members.at(-1)?.memberId : null,
    teamAdvice: await readTeamSuggestion(tx, access),
    version: ruleVersion,
  };
}
