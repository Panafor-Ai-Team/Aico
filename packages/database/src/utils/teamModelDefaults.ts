import { and, asc, eq, gt, isNull } from 'drizzle-orm';

import { modelAccessRules, organizationTeams } from '../schemas/aicoOrganization';
import type { LobeChatDatabase } from '../type';

type TeamDB = Pick<LobeChatDatabase, 'delete' | 'insert' | 'select'>;
type Team = Pick<typeof organizationTeams.$inferSelect, 'id' | 'isDefault' | 'orgId'>;

// Migration 0140 seeded these three IDs. A later backfill also added Auto.
// Only replace exact legacy sets on the default team. Empty means no access.
const legacyDefaults = [
  'openai/gpt-4o-mini',
  'google/gemini-2.0-flash-001',
  'deepseek/deepseek-chat-v3-0324',
];
export const resolveTeamModelIds = (isDefault: boolean, ids: string[]): string[] => {
  const expected = ids.includes('openrouter/auto')
    ? legacyDefaults.length + 1
    : legacyDefaults.length;
  if (isDefault && ids.length === expected && legacyDefaults.every((id) => ids.includes(id))) {
    return ['glm-5.3-flash'];
  }
  return ids;
};

// Serialize bulk edits and single toggles with the backfill, even for empty teams.
export const lockTeamForModelChange = async (
  tx: TeamDB,
  { orgId, teamId }: { orgId: string; teamId: string },
) => {
  const [team] = await tx
    .select()
    .from(organizationTeams)
    .where(
      and(
        eq(organizationTeams.id, teamId),
        isNull(organizationTeams.archivedAt),
        eq(organizationTeams.orgId, orgId),
      ),
    )
    .for('update');
  if (!team) throw new Error('TEAM_NOT_FOUND');
  return team;
};

/** Apply only while holding the team row lock. Dry runs read without locks. */
export const upgradeTeamDefaults = async (tx: TeamDB, team: Team, apply: boolean) => {
  if (!team.isDefault) return false;
  const scope = and(
    eq(modelAccessRules.orgId, team.orgId),
    eq(modelAccessRules.teamId, team.id),
    eq(modelAccessRules.scope, 'team'),
  );
  const rows = await tx
    .select({ modelId: modelAccessRules.modelId })
    .from(modelAccessRules)
    .where(scope);
  const ids = rows.map((row) => row.modelId);
  const resolved = resolveTeamModelIds(team.isDefault, ids);
  if (resolved === ids) return false;

  if (apply) {
    await tx.delete(modelAccessRules).where(scope);
    await tx.insert(modelAccessRules).values(
      resolved.map((modelId) => ({
        modelId,
        orgId: team.orgId,
        scope: 'team',
        teamId: team.id,
      })),
    );
  }
  return true;
};

export const migrateTeamModelDefaults = async (
  db: { transaction: <T>(work: (tx: TeamDB) => Promise<T>) => Promise<T> },
  { apply = false, batchSize = 100 }: { apply?: boolean; batchSize?: number } = {},
) => {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new RangeError('Batch size must be between 1 and 100');
  }
  let cursor: string | undefined;
  let matched = 0;
  let scanned = 0;
  while (true) {
    const page = await db.transaction(async (tx) => {
      const query = tx
        .select({
          id: organizationTeams.id,
          isDefault: organizationTeams.isDefault,
          orgId: organizationTeams.orgId,
        })
        .from(organizationTeams)
        .where(
          and(
            eq(organizationTeams.isDefault, true),
            isNull(organizationTeams.archivedAt),
            cursor === undefined ? undefined : gt(organizationTeams.id, cursor),
          ),
        )
        .orderBy(asc(organizationTeams.id))
        .limit(batchSize);
      const teams = await (apply ? query.for('update') : query);
      let count = 0;
      for (const team of teams) {
        if (await upgradeTeamDefaults(tx, team, apply)) count++;
      }
      return { count, lastId: teams.at(-1)?.id, size: teams.length };
    });
    matched += page.count;
    scanned += page.size;
    if (page.size < batchSize) return { matched, scanned };
    cursor = page.lastId;
  }
};
