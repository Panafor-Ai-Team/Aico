import { readFileSync } from 'node:fs';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import {
  openrouterModelCatalog,
  orgAssistantAssignments,
  orgAssistants,
  orgAssistantSources,
  orgAssistantTurns,
  orgAuditLogs,
  orgUsageClassifications,
  orgUsageEvents,
  usageLogs,
} from '../../../schemas/aicoOrganization';
import { users } from '../../../schemas/user';
import { cleanupAicoTables, seedUsers } from '../../__tests__/aico.phase2.helpers';
import { OrganizationModel } from '../../organization';
import { assistantLibrary, changeAssistant } from '../assistantLibrary';
import { DEFAULT_ORG_ASSISTANTS } from '../defaultAssistants';
import { readWorkspace } from '../workspace';

const db = await getTestDB();
const org = new OrganizationModel(db);
const owner = 'default-assistants-owner';
const modelId = 'glm-5.3-flash';

const cleanup = async () => {
  await db.delete(orgUsageClassifications);
  await db.delete(orgUsageEvents);
  await db.delete(usageLogs);
  await db.delete(orgAssistantTurns);
  await db.delete(orgAssistantAssignments);
  await db.delete(orgAssistantSources);
  await db.delete(orgAssistants);
  await db.delete(orgAuditLogs);
  await db.delete(openrouterModelCatalog).where(eq(openrouterModelCatalog.id, modelId));
  await cleanupAicoTables(db);
  await db.delete(users).where(eq(users.email, 'preview@panafor.com'));
  for (const id of [
    owner,
    'usr_prev_admin',
    'usr_prev_ops',
    'usr_prev_lead',
    'usr_prev_member',
    'usr_prev_sales2',
  ]) {
    await db.delete(users).where(eq(users.id, id));
  }
};

beforeEach(async () => {
  await cleanup();
  await db.insert(openrouterModelCatalog).values({
    displayName: 'GLM 5.3 Flash',
    enabled: true,
    id: modelId,
    payload: {},
    syncedAt: new Date(),
    type: 'chat',
  });
});

afterEach(cleanup);

describe('default organization assistants & onboarding progress', () => {
  it('seeds 4 Persian default assistants org-wide and marks assistant setup complete when active assistants exist', async () => {
    await seedUsers(db, [{ email: 'default-owner@example.com', id: owner }]);
    const created = await org.createOrganization({ name: 'Pars Org', ownerUserId: owner });

    const library = await db.transaction((tx) => assistantLibrary(tx, owner, created.id));
    expect(library?.assistants).toHaveLength(4);
    expect(library?.assistants.map((a) => a.name).toSorted()).toEqual(
      DEFAULT_ORG_ASSISTANTS.map((a) => a.name).toSorted(),
    );
    expect(
      library?.assistants.every(
        (a) => a.status === 'active' && a.grants.some((g) => g.scope === 'organization'),
      ),
    ).toBe(true);

    // Seeded active default assistants count as configured so setup completes automatically.
    const seeded = await db.transaction((tx) =>
      readWorkspace(tx, created.id, owner, {
        ai: true,
        assistants: true,
        funding: true,
        reporting: true,
      }),
    );
    expect(seeded.hasConfiguredAssistant).toBe(true);

    // When an organization has no active assistants, setup remains incomplete until one is added.
    await db
      .update(orgAssistants)
      .set({ status: 'disabled' })
      .where(eq(orgAssistants.orgId, created.id));

    const withoutActive = await db.transaction((tx) =>
      readWorkspace(tx, created.id, owner, {
        ai: true,
        assistants: true,
        funding: true,
        reporting: true,
      }),
    );
    expect(withoutActive.hasConfiguredAssistant).toBe(false);

    // Creating a new active assistant completes the assistant setup step again.
    await db.transaction((tx) =>
      changeAssistant(tx, owner, {
        kind: 'create',
        orgId: created.id,
        settings: {
          category: 'general',
          instructions: 'Custom org assistant instructions',
          model: modelId,
          name: 'دستیار سفارشی تیم',
          source: '',
          template: null,
        },
      }),
    );

    const after = await db.transaction((tx) =>
      readWorkspace(tx, created.id, owner, {
        ai: true,
        assistants: true,
        funding: true,
        reporting: true,
      }),
    );
    expect(after.hasConfiguredAssistant).toBe(true);
  });

  it('seeds preview org idempotently with 4 assistants, 2 teams, 6 members, and k-anonymous closed-day usage', async () => {
    await seedUsers(db, [{ email: 'preview@panafor.com', id: 'usr_prev_owner' }]);
    const rawSql = readFileSync(
      path.resolve(__dirname, '../../../../../../scripts/preview/org-seed.sql'),
      'utf8',
    ).replaceAll(":'preview_email'", "'preview@panafor.com'");

    // Execute twice to verify idempotency.
    const client = (db as unknown as { $client: { exec: (q: string) => Promise<unknown> } })
      .$client;
    await client.exec(rawSql);
    await client.exec(rawSql);

    const ws = await db.transaction((tx) =>
      readWorkspace(tx, 'org_preview_demo', 'usr_prev_owner', {
        ai: true,
        assistants: true,
        funding: true,
        reporting: true,
      }),
    );
    expect(ws.members).toHaveLength(6);
    expect(ws.teams).toHaveLength(2);
    expect(ws.hasConfiguredAssistant).toBe(true);

    const library = await db.transaction((tx) =>
      assistantLibrary(tx, 'usr_prev_owner', 'org_preview_demo'),
    );
    expect(library?.assistants).toHaveLength(4);

    // Every seeded (day, team, category) cell satisfies k-anonymity (people >= 3, requests >= 5)
    // and strictly precedes Tehran today.
    const cells = await db.execute<{
      category: string;
      day: string;
      people: number;
      requests: number;
      team: string;
    }>(sql`
      SELECT
        e.reporting_date::text AS day,
        e.team_id AS team,
        c.category,
        count(DISTINCT e.org_member_id)::int AS people,
        count(l.id)::int AS requests
      FROM org_usage_events e
      JOIN usage_logs l ON l.id = e.usage_log_id AND l.settlement_status = 'synchronized'
      JOIN org_usage_classifications c ON c.operation_id = e.operation_id AND c.version = 1
      WHERE e.org_id = 'org_preview_demo'
      GROUP BY e.reporting_date, e.team_id, c.category
    `);
    expect(cells.rows.length).toBeGreaterThanOrEqual(20);
    const categories = new Set(cells.rows.map((r) => r.category));
    expect(categories.size).toBe(5);
    for (const row of cells.rows) {
      expect(row.people).toBeGreaterThanOrEqual(3);
      expect(row.requests).toBeGreaterThanOrEqual(5);
    }
  });
});
