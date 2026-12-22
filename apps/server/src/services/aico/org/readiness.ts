// Run on an isolated restore before adding archive or attribution columns.
// Keep counts aggregated here. Never send identifiers, prompts, keys or raw errors to stdout.
export const readinessQueries = {
  teams: `
    WITH links AS (
      SELECT m.id, m.status,
        count(l.id) AS assignments,
        count(t.id) FILTER (WHERE t.org_id = m.org_id AND to_jsonb(t)->>'archived_at' IS NULL) AS valid
      FROM organization_members m
      LEFT JOIN organization_team_members l ON l.org_member_id = m.id
      LEFT JOIN organization_teams t ON t.id = l.team_id
      GROUP BY m.id, m.status
    ), defaults AS (
      SELECT o.id, count(t.id) AS n
      FROM organizations o LEFT JOIN organization_teams t ON t.org_id = o.id AND t.is_default
        AND to_jsonb(t)->>'archived_at' IS NULL
      WHERE o.status <> 'deleted' GROUP BY o.id
    )
    SELECT count(*) FILTER (WHERE status = 'active' AND assignments = 0) AS missing_links,
           count(*) FILTER (WHERE assignments > 1) AS duplicate_links,
           count(*) FILTER (WHERE assignments <> valid) AS invalid_links,
           count(*) FILTER (WHERE status <> 'active' AND assignments > 0) AS inactive_links,
           count(*) FILTER (WHERE status = 'revocation_pending') AS pending_removals,
           (SELECT count(*) FROM defaults WHERE n <> 1) AS invalid_defaults,
           (SELECT count(*) FROM model_access_rules r LEFT JOIN organization_teams t
              ON t.id = r.team_id AND t.org_id = r.org_id
              WHERE r.scope = 'team' AND t.id IS NULL) AS invalid_team_rules
    FROM links`,
  budgets: `
    WITH grants AS (
      SELECT b.*, m.status AS member_status,
          coalesce(b.pending_period_amount_micro_usd, 0)::numeric AS prepaid
      FROM member_budgets b LEFT JOIN organization_members m
        ON m.id = b.org_member_id AND m.org_id = b.org_id
    )
    SELECT count(*) FILTER (WHERE member_status IS NULL) AS invalid_scope,
           count(*) FILTER (WHERE is_active AND member_status <> 'active') AS inactive_member_grants,
           count(*) FILTER (WHERE is_active) AS active_grants,
           count(*) FILTER (WHERE is_active AND period = 'total') AS legacy_total,
           count(*) FILTER (WHERE is_active AND next_renewal_at <= current_timestamp) AS due_renewals,
           count(*) FILTER (WHERE is_active AND prepaid > 0) AS prepaid_grants,
           coalesce(sum(prepaid) FILTER (WHERE is_active), 0)::text AS prepaid_micro_usd,
           coalesce(sum(CASE WHEN period_amount_micro_usd > 0 THEN period_amount_micro_usd
              ELSE greatest(reserved_micro_usd - prepaid, 0) END)
              FILTER (WHERE is_active), 0)::text AS current_grants_micro_usd,
           count(*) FILTER (WHERE is_active AND (prepaid < 0 OR period_amount_micro_usd < 0
              OR reserved_micro_usd < prepaid
              OR (period_amount_micro_usd > 0 AND reserved_micro_usd <> period_amount_micro_usd + prepaid)))
              AS inconsistent_reservations
    FROM grants`,
  // Allocation and renewal receipts may record unsigned amounts. Sum snapshot deltas
  // per organization, keeping incomplete histories separate from zero-origin totals.
  wallets: `
    WITH balances AS (
      SELECT o.id, o.wallet_balance_micro_usd AS balance,
             count(w.id) AS receipts,
             count(w.id) FILTER (WHERE w.balance_after_micro_usd IS NULL OR w.balance_before_micro_usd IS NULL) AS gaps,
             sum(w.balance_after_micro_usd::numeric - w.balance_before_micro_usd) AS delta
      FROM organizations o LEFT JOIN wallet_transactions w ON w.org_id = o.id GROUP BY o.id
    )
    SELECT count(*) AS organizations,
           coalesce(sum(balance), 0)::text AS wallet_micro_usd,
           count(*) FILTER (WHERE gaps > 0 OR (receipts = 0 AND balance <> 0)) AS incomplete_history,
           count(*) FILTER (WHERE gaps = 0 AND receipts > 0 AND balance <> delta) AS nonzero_origin_or_drift
    FROM balances`,
  holds: `
    SELECT count(*) AS open_holds,
           count(*) FILTER (WHERE h.mode = 'shadow') AS shadow_holds,
           count(*) FILTER (WHERE h.expires_at <= current_timestamp) AS expired_open_holds,
           count(*) FILTER (WHERE h.mode = 'shadow' AND h.budget_epoch IS NULL) AS shadow_without_epoch,
           count(*) FILTER (WHERE b.id IS NULL OR m.id IS NULL OR h.mode NOT IN ('shadow','enforce')
             OR (h.mode = 'enforce' AND h.budget_epoch IS NULL)
             OR h.budget_epoch < 0 OR h.budget_epoch > b.ledger_epoch) AS invalid_hold_scope,
           count(*) FILTER (WHERE h.budget_epoch < b.ledger_epoch) AS prior_epoch_holds
    FROM usage_holds h LEFT JOIN member_budgets b
      ON h.budget_id = b.id AND h.org_id = b.org_id AND h.org_member_id = b.org_member_id
    LEFT JOIN organization_members m
      ON m.id = b.org_member_id AND m.org_id = h.org_id AND m.user_id = h.user_id
    WHERE h.status = 'open' AND h.subject_type = 'budget'`,
  outbox: `
    SELECT count(*) FILTER (WHERE status = 'failed') AS failed,
           count(*) FILTER (WHERE status IN ('pending','processing')) AS outstanding,
           floor(extract(epoch FROM current_timestamp - min(created_at) FILTER
                (WHERE status IN ('pending','processing')))) AS oldest_outstanding_seconds
    FROM aico_key_outbox WHERE org_id IS NOT NULL OR org_member_id IS NOT NULL`,
  ledger: `
    SELECT paused, snapshot_completed_at IS NOT NULL AS snapshot_completed
    FROM aico_ledger_state WHERE id = 'default'`,
};

type Counts = Record<string, boolean | null | number | string>;

export const readOrganizationReadiness = async (
  query: (statement: string) => Promise<{ rows: Counts[] }>,
) => {
  const report: Record<string, Counts | null> = {};
  await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await query("SET LOCAL statement_timeout = '30s'");
    await query("SET LOCAL lock_timeout = '2s'");
    for (const [name, statement] of Object.entries(readinessQueries)) {
      const result = await query(statement);
      report[name] = result.rows[0] ?? null;
    }
    return report;
  } finally {
    await query('ROLLBACK');
  }
};
