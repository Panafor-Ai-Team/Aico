import type { Client } from 'pg';

// The compared copies must be quiescent and at the same recovery boundary.
// Compare all original fields, including identity, amounts, pointers and
// ciphertext, without reading any plaintext, keys or identifiers into Node.
const original = [
  'users',
  'topics',
  'messages',
  'files',
  'messages_files',
  'organizations',
  'organization_members',
  'organization_teams',
  'organization_team_members',
  'organization_invites',
  'model_access_rules',
  'wallet_transactions',
  'user_wallets',
  'member_budgets',
  'usage_holds',
  'usage_logs',
  'aico_renewal_batches',
  'aico_key_outbox',
  'aico_security_audit_logs',
  'aico_ledger_state',
];
const added = [
  'org_usage_events',
  'org_assistant_assignments',
  'org_assistant_sources',
  'org_assistant_turns',
  'org_assistants',
  'member_budget_cycles',
  'org_audit_logs',
  'org_budget_requests',
  'org_edit_previews',
  'org_grant_events',
  'org_notices',
  'org_team_limits',
  'org_usage_turn_links',
  'organization_team_admins',
  'org_manager_limits',
  'org_classifier_budget_days',
  'org_classifier_jobs',
  'org_manager_answers',
  'org_manager_threads',
  'org_report_schedules',
  'org_usage_classifications',
];
const attribution = [
  'authorized_at',
  'reporting_date',
  'reporting_time_zone_version',
  'team_id',
  'team_name',
  'member_generation',
  'assistant_id',
  'assistant_version',
  'work_category',
  'requested_model_id',
  'auto_selected',
];
const additions: Record<string, string[]> = {
  organization_members: ['membership_generation'],
  organization_teams: ['archived_at', 'archived_by_member_id', 'archived_into_team_id'],
  organization_invites: [
    'target_team_id',
    'assistant_ids',
    'inviter_generation',
    'accepted_at',
    'accepted_funding',
    'accepted_membership_generation',
    'accepted_by_user_id',
    'promised_amount_micro_usd',
    'promised_period',
  ],
  organizations: [
    'reporting_time_zone',
    'reporting_time_zone_version',
    'privacy_notice_version',
    'alert_settings',
  ],
  member_budgets: ['base_amount_micro_usd', 'temporary_micro_usd', 'grant_revision'],
  usage_holds: attribution,
  usage_logs: [...attribution, 'budget_id', 'budget_epoch'],
};

const names = [...original, ...added];
type Columns = Map<string, string>;

async function catalog(db: Client) {
  const result = await db.query<{ name: string; column_name: string; kind: string }>(
    `
    SELECT c.relname AS name,a.attname AS column_name, format_type(a.atttypid,a.atttypmod) AS kind
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p')
    AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum
  `,
    [names],
  );
  const tables = new Map<string, Columns>();
  for (const row of result.rows) {
    if (!tables.has(row.name)) tables.set(row.name, new Map());
    tables.get(row.name)!.set(row.column_name, row.kind);
  }
  return tables;
}

export function compareShape(table: string, source: Columns, target: Columns, upgrade: boolean) {
  const extra = upgrade ? (additions[table] ?? []) : [];
  if (
    !source.size ||
    source.size + extra.length !== target.size ||
    [...source].some(([col, type]) => target.get(col) !== type) ||
    extra.some((col) => source.has(col) || !target.has(col))
  )
    throw new Error('UNEXPECTED_RESTORE_SHAPE');
  return extra;
}
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

async function readOnly(db: Client) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query(`SET LOCAL search_path = pg_catalog;
    SET LOCAL row_security=off; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='120s';
    SET LOCAL TimeZone='UTC'; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL bytea_output='hex';
    SET LOCAL extra_float_digits=3; SET LOCAL IntervalStyle='postgres'`);
  return (
    await db.query<{
      identity: string;
    }>(`SELECT concat_ws('/',current_database(),pg_postmaster_start_time(),
    (SELECT oid FROM pg_database WHERE datname=current_database())) AS identity`)
  ).rows[0].identity;
}

async function digests(db: Client, name: string, columns: Columns) {
  const projection = [...columns.keys()].map(quote).join(',');
  // Sort fixed-size digests in PostgreSQL. Multiplicity matters even on tables
  // with no single primary key. Only one bounded page per copy is held locally.
  await db.query(`DECLARE restore_rows NO SCROLL CURSOR FOR
    SELECT sha256(convert_to(row_to_json(r)::text,'UTF8')) AS digest
    FROM (SELECT ${projection} FROM public.${quote(name)}) r ORDER BY digest`);
}

export async function compareCopies(source: Client, target: Client, upgrade: boolean) {
  try {
    const [leftId, rightId] = await Promise.all([readOnly(source), readOnly(target)]);
    if (!leftId || !rightId || leftId === rightId) throw new Error('DISTINCT_RESTORES_REQUIRED');
    const [left, right] = await Promise.all([catalog(source), catalog(target)]);
    const differences: string[] = [];
    let rows = 0;
    for (const table of names) {
      const a = left.get(table);
      const b = right.get(table);
      if (added.includes(table) && upgrade) {
        if (a || !b) throw new Error('UNEXPECTED_MIGRATION_BOUNDARY');
        if ((await target.query(`SELECT 1 FROM public.${quote(table)} LIMIT 1`)).rows.length)
          differences.push(table);
        continue;
      }
      if (!a || !b) throw new Error('MISSING_RESTORE_TABLE');
      const extra = compareShape(table, a, b, upgrade);
      if (extra.length) {
        const unexpected = extra.map((col) => {
          if (col === 'membership_generation') return '"membership_generation" IS DISTINCT FROM 1';
          if (col === 'grant_revision') return '"grant_revision" IS DISTINCT FROM 0';
          return quote(col) + ' IS NOT NULL';
        });
        if (
          (
            await target.query(
              `SELECT 1 FROM public.${quote(table)} WHERE ${unexpected.join(' OR ')} LIMIT 1`,
            )
          ).rows.length
        )
          differences.push(table);
      }
      await Promise.all([digests(source, table, a), digests(target, table, a)]);
      while (true) {
        const [before, after] = await Promise.all(
          [source, target].map(
            async (db) =>
              (await db.query<{ digest: Buffer }>('FETCH FORWARD 1024 FROM restore_rows')).rows,
          ),
        );
        if (
          before.length !== after.length ||
          before.some((v, i) => !v.digest.equals(after[i].digest))
        ) {
          differences.push(table);
          break;
        }
        rows += before.length;
        if (before.length < 1024) break;
      }
      await Promise.all([source.query('CLOSE restore_rows'), target.query('CLOSE restore_rows')]);
    }
    return {
      comparedTables: names.length,
      differences: [...new Set(differences)],
      matchedRows: rows,
    };
  } finally {
    await Promise.all([source.query('ROLLBACK'), target.query('ROLLBACK')]);
  }
}
