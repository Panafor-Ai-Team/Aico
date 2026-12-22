import { createHash } from 'node:crypto';

import { creditUnit } from '@lobechat/business-const';
import { TRPCError } from '@trpc/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { readWorkspaceScope } from '@/database/models/organization/governance';
import {
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
} from '@/database/schemas/aicoOrganization';
import type { Transaction } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import { classificationCategory } from './usageClassifierService';

const id = z.string().min(1).max(128);
export const reportScope = z
  .object({ orgId: id, teamId: id.optional(), memberId: id.optional() })
  .strict();
export const reportInput = reportScope.extend({ from: z.string().date(), to: z.string().date() });
export type ReportInput = z.infer<typeof reportInput>;
export const classificationVersion = 1;
// Old per-hold model keys cannot prove independent prompts. Keep their
// charges in totals but withhold category detail and team suggestions.
// Check width separately to avoid running a counted regex for each charge.
export const classifiedTurnPattern = '^turn-v2:[0-9a-f]+$';

export function reportingEnabled() {
  return (
    aicoEnv.AICO_ORG_WORKSPACE &&
    aicoEnv.AICO_ORG_USAGE_ATTRIBUTION &&
    aicoEnv.AICO_ORG_REPORTS_ENABLED
  );
}

export function denyReport(): never {
  throw new TRPCError({ code: 'FORBIDDEN', message: 'ORG_REPORT_FORBIDDEN' });
}

export async function authorizeReport(
  tx: Transaction,
  userId: string,
  input: z.infer<typeof reportScope>,
) {
  if (!reportingEnabled()) denyReport();
  const { orgId, memberId, teamId } = input;
  const actor = await readWorkspaceScope(tx, orgId, userId);
  actor.managedTeamIds.sort();
  if (
    !actor.manager &&
    (!actor.managedTeamIds.length || (teamId && !actor.managedTeamIds.includes(teamId)))
  )
    denyReport();

  const teamIds = teamId ? [teamId] : actor.manager ? [] : actor.managedTeamIds;
  if (teamId) {
    const [team] = await tx
      .select({ id: organizationTeams.id })
      .from(organizationTeams)
      .where(
        and(
          eq(organizationTeams.id, teamId),
          eq(organizationTeams.orgId, orgId),
          isNull(organizationTeams.archivedAt),
        ),
      );
    if (!team) denyReport();
  }
  let memberGeneration: number | null = null;
  if (memberId) {
    const [member] = await tx
      .select({
        generation: organizationMembers.membershipGeneration,
        teamId: organizationTeamMembers.teamId,
      })
      .from(organizationMembers)
      .leftJoin(
        organizationTeamMembers,
        eq(organizationTeamMembers.orgMemberId, organizationMembers.id),
      )
      .where(
        and(
          eq(organizationMembers.id, memberId),
          eq(organizationMembers.orgId, orgId),
          eq(organizationMembers.status, 'active'),
        ),
      );
    if (!member || (teamIds.length && (!member.teamId || !teamIds.includes(member.teamId))))
      denyReport();
    memberGeneration = member.generation;
  }
  const [org] = await tx
    .select({
      zone: organizations.reportingTimeZone,
      version: organizations.reportingTimeZoneVersion,
    })
    .from(organizations)
    .where(and(eq(organizations.id, orgId), eq(organizations.status, 'active')));
  if (!org?.zone || !org.version)
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'ORG_ZONE_REQUIRED' });
  return {
    actor,
    orgId,
    teamIds,
    memberId: memberId ?? null,
    memberGeneration,
    organizationWide: teamIds.length === 0,
    zone: org.zone,
    zoneVersion: org.version,
  };
}
export type ReportAccess = Awaited<ReturnType<typeof authorizeReport>>;

interface Cell {
  assistants: number;
  assistantUsers: number;
  category: string | null;
  day: string;
  estimated: string;
  estimates: number;
  micro: string;
  otherSamples: number;
  otherUsers: number;
  people: number;
  requests: number;
  samples: number;
  team: string | null;
  unresolved: number;
  zone: number;
}
function total() {
  return { micro: 0n, requests: 0, estimated: 0n, estimates: 0, unresolved: 0 };
}
function add(value: ReturnType<typeof total>, row: Cell) {
  value.micro += BigInt(row.micro);
  value.requests += row.requests;
  value.estimated += BigInt(row.estimated);
  value.estimates += row.estimates;
  value.unresolved += row.unresolved;
}
function serialize(value: ReturnType<typeof total>) {
  return { ...value, micro: String(value.micro), estimated: String(value.estimated) };
}

// Every disclosed cell must be safe even at the intersection of all allowed
// filters (one historical team, one closed day). Never release a subtotal
// from which a hidden residual can be recovered by subtracting adjacent days.
export function summarizeCells(rows: Cell[], member: boolean, today: string, classifier: boolean) {
  const totals = total();
  const days = new Map<string, ReturnType<typeof total>>();
  const categories = new Map<z.infer<typeof classificationCategory>, ReturnType<typeof total>>();
  let withheld: 'individual' | 'incomplete' | 'small' | null = member
    ? 'individual'
    : !classifier
      ? 'incomplete'
      : null;
  let assistantRequests: number | null = member ? null : 0;
  for (const row of rows) {
    add(totals, row);
    const day = days.get(row.day) ?? total();
    add(day, row);
    days.set(row.day, day);
    if (!row.team || row.day >= today || row.unresolved > 0 || row.estimates > 0) {
      withheld ??= 'incomplete';
      assistantRequests = null;
    }
    if (!row.requests) continue;
    if (assistantRequests !== null) {
      if (
        (row.assistants > 0 && (row.assistants < 5 || row.assistantUsers < 3)) ||
        (row.requests > row.assistants &&
          (row.requests - row.assistants < 5 || row.otherSamples < 5 || row.otherUsers < 3))
      )
        assistantRequests = null;
      else assistantRequests += row.assistants;
    }
    const parsed = classificationCategory.safeParse(row.category);
    if (!parsed.success) {
      withheld ??= 'incomplete';
      continue;
    }
    if (row.people < 3 || row.requests < 5 || row.samples < 5) withheld ??= 'small';
    const cell = categories.get(parsed.data) ?? total();
    add(cell, row);
    categories.set(parsed.data, cell);
  }
  const breakdown = withheld
    ? []
    : [...categories.entries()].map(([category, value]) => ({
        category,
        requests: value.requests,
        micro: String(value.micro),
        spendPercent:
          totals.micro > 0n ? Number((value.micro * 10000n) / totals.micro) / 100 : null,
        // A date range need not represent an entire funded cycle.
        budgetPercent: null,
        budgetReason: 'unverifiedCycle' as const,
      }));
  return {
    ...serialize(totals),
    assistantRequests,
    daily: [...days].map(([day, value]) => ({ day, ...serialize(value) })),
    breakdown,
    withheld,
    coverage: withheld ? null : categories.size ? totals.requests : 0,
  };
}

export async function readOrgReport(tx: Transaction, userId: string, input: ReportInput) {
  const { from, to } = reportInput.parse(input);
  if (from > to || Date.parse(to) - Date.parse(from) >= 366 * 86400000)
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'INVALID_DATE_RANGE' });
  const access = await authorizeReport(tx, userId, input);
  const { orgId, teamIds, memberId, memberGeneration, zone, zoneVersion, organizationWide } =
    access;
  const classifier = aicoEnv.AICO_ORG_CLASSIFIER_ENABLED;
  const now = new Date();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(now);
  // Only an authoritative settlement can supply billed USD. Shadow and
  // provider-owned attempts have no attributable charge, even with token data.
  const cells = await tx.execute<Cell & Record<string, unknown>>(sql`
  WITH scoped AS (
   SELECT e.reporting_date AS day,e.reporting_time_zone_version AS zone,e.team_id AS team,e.org_member_id,
    e.assistant_id,c.category,
    CASE WHEN c.source='model' AND length(c.window_key)=72 AND c.window_key ~ ${classifiedTurnPattern} THEN c.window_key
         WHEN c.source IN ('media','assistant') THEN 'operation:'||e.operation_id END AS sample,
    CASE WHEN l.settlement_status='synchronized' THEN l.cost_micro_usd END AS billed,
    CASE WHEN l.settlement_status='estimated' THEN l.cost_micro_usd END AS estimate
   FROM org_usage_events e
   LEFT JOIN usage_logs l ON e.mode='enforce' AND l.id=e.usage_log_id AND l.hold_id=e.hold_id
     AND l.org_id=e.org_id AND l.org_member_id=e.org_member_id AND l.billing_source='organization'
     AND l.member_generation=e.member_generation AND l.budget_id=e.budget_id AND l.budget_epoch=e.budget_epoch
   LEFT JOIN org_usage_classifications c ON ${classifier} AND c.org_id=e.org_id AND c.operation_id=e.operation_id AND c.version=${classificationVersion}
   WHERE e.org_id=${orgId} AND e.reporting_date BETWEEN ${from} AND ${to}
   AND e.reporting_time_zone_version IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM usage_logs invalid WHERE invalid.id=e.usage_log_id AND (
     invalid.billing_source<>'organization' OR invalid.org_id IS DISTINCT FROM e.org_id OR invalid.org_member_id IS DISTINCT FROM e.org_member_id))
   AND (e.outcome IS NULL OR e.outcome NOT IN ('released_rejected','not_metered','failed'))
   ${
     organizationWide
       ? sql``
       : sql`AND e.team_id IN (${sql.join(
           teamIds.map((t) => sql`${t}`),
           sql`,`,
         )})`
   }
   ${memberId ? sql`AND e.org_member_id=${memberId} AND e.member_generation=${memberGeneration}` : sql``}
  )
  SELECT day::text AS day,team,category,zone,
    count(distinct org_member_id) FILTER (WHERE billed IS NOT NULL)::int AS people,
    count(billed)::int AS requests,
    CASE WHEN count(billed) FILTER (WHERE sample IS NULL)>0 THEN 0
         ELSE count(distinct sample) FILTER (WHERE billed IS NOT NULL)::int END AS samples,
    count(distinct sample) FILTER (WHERE billed IS NOT NULL AND assistant_id IS NULL)::int AS "otherSamples",
    count(billed) FILTER (WHERE assistant_id IS NOT NULL)::int AS assistants,
    count(distinct org_member_id) FILTER (WHERE billed IS NOT NULL AND assistant_id IS NOT NULL)::int AS "assistantUsers",
    count(distinct org_member_id) FILTER (WHERE billed IS NOT NULL AND assistant_id IS NULL)::int AS "otherUsers",
    coalesce(sum(billed),0)::text AS micro,coalesce(sum(estimate),0)::text AS estimated,
    count(estimate)::int AS estimates,
    count(*) FILTER (WHERE billed IS NULL AND estimate IS NULL)::int AS unresolved
  FROM scoped GROUP BY day,team,category,zone ORDER BY day,team,category,zone
 `);
  // Member status is explicitly a current roster. Restrict the numerator
  // to matching membership generations and historical spending teams.
  const [roster] = (
    await tx.execute<{ members: number; funded: number; active: number }>(sql`
  SELECT count(distinct m.id)::int AS members,
   count(distinct m.id) FILTER (WHERE b.is_active AND b.renewal_status='active' AND b.period_amount_micro_usd>0)::int AS funded,
   count(distinct m.id) FILTER (WHERE l.id IS NOT NULL)::int AS active
  FROM organization_members m
  LEFT JOIN organization_team_members link ON link.org_member_id=m.id
  LEFT JOIN member_budgets b ON b.org_id=m.org_id AND b.org_member_id=m.id
  LEFT JOIN org_usage_events e ON e.org_id=m.org_id AND e.org_member_id=m.id AND e.member_generation=m.membership_generation
   AND e.mode='enforce' AND e.reporting_date BETWEEN ${from} AND ${to} AND e.reporting_time_zone_version IS NOT NULL
   ${organizationWide ? sql`` : sql`AND e.team_id=link.team_id`}
  LEFT JOIN usage_logs l ON l.id=e.usage_log_id AND l.hold_id=e.hold_id AND l.billing_source='organization'
   AND l.org_id=e.org_id AND l.org_member_id=e.org_member_id AND l.member_generation=e.member_generation
   AND l.budget_id=e.budget_id AND l.budget_epoch=e.budget_epoch AND l.settlement_status='synchronized'
  WHERE m.org_id=${orgId} AND m.status='active'
   ${
     organizationWide
       ? sql``
       : sql`AND link.team_id IN (${sql.join(
           teamIds.map((t) => sql`${t}`),
           sql`,`,
         )})`
   }
   ${memberId ? sql`AND m.id=${memberId} AND m.membership_generation=${memberGeneration}` : sql``}
 `)
  ).rows;
  const current = await authorizeReport(tx, userId, input);
  if (JSON.stringify(access) !== JSON.stringify(current)) denyReport();
  const data = {
    roster,
    ...summarizeCells(cells.rows, Boolean(memberId), today, classifier),
    scope: { orgId, teamIds, memberId, memberGeneration, organizationWide },
    from,
    to,
    zone,
    zoneVersion,
    zoneVersions: [...new Set(cells.rows.map((r) => r.zone))].toSorted((a, b) => a - b),
    sample: 'settledRequests' as const,
    currency: 'microUSD' as const,
    // Bind exports and AI citations to the authorized viewer's display unit.
    displayUnit: creditUnit(current.actor.role),
  };
  const revision = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  return {
    access,
    report: { ...data, canExport: access.actor.manager, revision, asOf: now.toISOString() },
  };
}
export type OrgReportData = Awaited<ReturnType<typeof readOrgReport>>['report'];
