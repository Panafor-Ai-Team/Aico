import { sql } from 'drizzle-orm';

import type { Transaction } from '@/database/type';

// The first successful request is only a receipt anchor. Its original cost and
// tokens stay unchanged. The fee is a separate line in the same grant.
export async function collectAnalysisFees(tx: Transaction) {
  const result = await tx.execute(sql`
    WITH eligible AS MATERIALIZED (
      SELECT f.sample,f.micro,b.id,receipt.id AS log_id
      FROM org_analysis_fees f
      JOIN member_budgets b ON b.id=f.budget_id AND b.org_id=f.org_id
        AND b.org_member_id=f.member_id AND b.ledger_epoch=f.epoch
        AND b.is_active AND b.renewal_status='active'
        AND (b.next_renewal_at IS NULL OR b.next_renewal_at>statement_timestamp())
      JOIN organizations o ON o.id=f.org_id AND o.status='active'
        AND o.reporting_time_zone_version=f.zone_version
      JOIN organization_members m ON m.id=f.member_id AND m.org_id=f.org_id
        AND m.status='active' AND m.membership_generation=f.generation
      JOIN organization_team_members tm ON tm.org_member_id=m.id AND tm.team_id=f.team_id
      JOIN organization_teams t ON t.id=tm.team_id AND t.org_id=f.org_id AND t.archived_at IS NULL
      JOIN LATERAL (
        SELECT l.id FROM org_usage_events e
        JOIN usage_logs l ON l.id=e.usage_log_id AND l.hold_id=e.hold_id
          AND l.org_id=f.org_id AND l.org_member_id=f.member_id AND l.user_id=m.user_id
          AND l.budget_id=f.budget_id AND l.budget_epoch=f.epoch
          AND l.member_generation=f.generation AND l.team_id=f.team_id
          AND l.reporting_date=e.reporting_date AND l.reporting_time_zone_version=f.zone_version
          AND l.billing_source='organization' AND l.settlement_status='synchronized' AND l.cost_micro_usd>0
        WHERE e.org_id=f.org_id AND e.org_member_id=f.member_id AND e.member_generation=f.generation
          AND e.budget_id=f.budget_id AND e.budget_epoch=f.epoch AND e.team_id=f.team_id
          AND e.mode='enforce' AND e.operation IN ('chat','image','video','embeddings','object','transcribe','tts') AND e.outcome='usage' AND e.completed_at IS NOT NULL
          AND e.reporting_date=f.day+1 AND e.reporting_time_zone_version=f.zone_version
        ORDER BY e.completed_at,e.operation_id LIMIT 1
      ) receipt ON true
      -- A reporting outage must not invalidate a qualifying next-day receipt.
      WHERE f.log_id IS NULL AND f.day <
        (statement_timestamp() AT TIME ZONE o.reporting_time_zone)::date
        AND EXISTS (SELECT 1 FROM aico_ledger_state WHERE id='default' AND NOT paused AND snapshot_completed_at IS NOT NULL)
      -- An exhausted grant must not starve another.
      ORDER BY b.id,f.sample FOR UPDATE OF b,f SKIP LOCKED
        FOR SHARE OF o,m,t,tm SKIP LOCKED
    ), amounts AS (
      SELECT id,sum(micro) AS cost FROM eligible GROUP BY id
    ), charged AS (
      UPDATE member_budgets b SET settled_usage_micro_usd=b.settled_usage_micro_usd+a.cost,
        updated_at=clock_timestamp()
      FROM amounts a WHERE b.id=a.id AND a.cost <=
        (CASE WHEN b.period_amount_micro_usd>0 THEN b.period_amount_micro_usd
          ELSE greatest(0,b.reserved_micro_usd-coalesce(b.pending_period_amount_micro_usd,0)) END)
        - greatest(0,b.settled_usage_micro_usd)-greatest(0,b.held_micro_usd)
      RETURNING b.id
    )
    UPDATE org_analysis_fees f SET log_id=e.log_id
    FROM eligible e JOIN charged c ON c.id=e.id WHERE f.sample=e.sample AND f.log_id IS NULL
    RETURNING f.micro
  `);
  return result.rows.length;
}
