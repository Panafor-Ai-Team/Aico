import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import {
  memberBudgets,
  modelAccessRules,
  openrouterModelCatalog,
  organizationMembers,
  organizationTeamAdmins,
  organizationTeamMembers,
  orgAssistantAssignments,
  orgAssistants,
  orgAssistantSources,
  orgAssistantTurns,
  orgAuditLogs,
  usageHolds,
  usageLogs,
} from '../../../schemas/aicoOrganization';
import { users } from '../../../schemas/user';
import { cleanupAicoTables, seedUsers } from '../../__tests__/aico.phase2.helpers';
import { AicoUsageLedgerModel, type PlaceHoldParams } from '../../aicoUsageLedger';
import { OrganizationModel } from '../../organization';
import {
  type AssistantChange,
  assistantLibrary,
  changeAssistant,
  readAssistantSource,
} from '../assistantLibrary';
import {
  assignInvitedAssistants,
  beginAssistantTurn,
  ensureAssistantAuthorization,
  finishAssistantTurn,
  listAssigned,
  ownAssistantHistory,
  validateInvitedAssistants,
} from '../assistants';

const db = await getTestDB();
const org = new OrganizationModel(db);
const owner = 'owner',
  user = 'member',
  foreign = 'other',
  admin = 'admin';
const settings = {
  name: 'Helper',
  model: 'example-model',
  instructions: 'Protected',
  source: 'Org reference',
  sourceApproved: true,
  category: 'general',
  template: null,
};
let orgId: string, memberId: string, teamId: string, id: string, otherId: string;
const change = (input: AssistantChange, actor = owner) =>
  db.transaction((tx) => changeAssistant(tx, actor, input));
const run = (version: number, requestId = randomUUID(), actor = user) =>
  db.transaction((tx) =>
    beginAssistantTurn(tx, actor, { id, orgId, version, requestId, prompt: 'Hi' }),
  );
const cleanup = async () => {
  await db.delete(orgAssistantTurns);
  await db.delete(orgAssistantAssignments);
  await db.delete(orgAssistantSources);
  await db.delete(orgAssistants);
  await db.delete(orgAuditLogs);
  await db.delete(organizationTeamAdmins);
  await db.delete(openrouterModelCatalog).where(eq(openrouterModelCatalog.id, settings.model));
  await cleanupAicoTables(db);
};
beforeEach(async () => {
  await cleanup();
  await seedUsers(
    db,
    [owner, user, foreign, admin].map((id) => ({ id, email: id + '@example.com' })),
  );
  orgId = (await org.createOrganization({ name: 'First', ownerUserId: owner })).id;
  otherId = (await org.createOrganization({ name: 'Second', ownerUserId: foreign })).id;
  teamId = (await org.getDefaultTeam(orgId))!.id;
  const [member] = await db
    .insert(organizationMembers)
    .values({ orgId, userId: user, status: 'active' })
    .returning();
  memberId = member.id;
  await db.insert(organizationTeamMembers).values({ teamId, orgMemberId: memberId });
  await db
    .insert(openrouterModelCatalog)
    .values({ id: settings.model, enabled: true, type: 'chat', syncedAt: new Date() });
  await db
    .insert(modelAccessRules)
    .values({ teamId, orgId, scope: 'team', modelId: settings.model });
  id = (await change({ kind: 'create', orgId, settings })).id;
});
afterEach(cleanup);
describe('organization-owned assistants', () => {
  it('keeps reference material out of the library and authorizes every editor review', async () => {
    const library = await assistantLibrary(db, owner, orgId);
    expect(JSON.stringify(library)).not.toContain(settings.source);
    expect(library?.assistants[0].hasSource).toBe(true);
    const read = (actor: string, version = 1, tenant = orgId) =>
      db.transaction((tx) => readAssistantSource(tx, actor, { id, orgId: tenant, version }));
    await expect(read(owner)).resolves.toBe(settings.source);
    await org.assignManager({ userId: admin, orgId, role: 'admin' });
    await expect(read(admin)).rejects.toThrow();
    await expect(read(user)).rejects.toThrow();
    await expect(read(foreign, 1, otherId)).rejects.toThrow();
    await change({ orgId, id, kind: 'assign', version: 1, target: { scope: 'organization' } });
    await expect(read(owner)).rejects.toThrow();
    await expect(read(owner, 2)).resolves.toBe(settings.source);
  });
  it('retains the existing grant when only the name changes and replaces it on a reviewed content change', async () => {
    const [source] = await db.select().from(orgAssistantSources);
    await change({
      orgId,
      id,
      kind: 'edit',
      version: 1,
      settings: { ...settings, name: 'Renamed' },
    });
    expect(await db.select().from(orgAssistantSources)).toEqual([source]);
    await change({
      orgId,
      id,
      kind: 'edit',
      version: 2,
      settings: { ...settings, source: 'New content' },
    });
    const rows = await db.select().from(orgAssistantSources);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === source.id)).toMatchObject({
      content: null,
      revokedAt: expect.any(Date),
    });
    expect(rows.find((r) => r.id !== source.id)).toMatchObject({
      content: 'New content',
      revokedAt: null,
      version: 3,
    });
  });
  it('rejects unreviewed changes and malformed content without replacing a live source', async () => {
    for (const patch of [
      { sourceApproved: false },
      { source: 'bad\u0000bytes' },
      { source: 'a'.repeat(8001) },
    ]) {
      await expect(
        change({ orgId, id, kind: 'edit', version: 1, settings: { ...settings, ...patch } }),
      ).rejects.toThrow('INVALID_ASSISTANT_SOURCE');
    }
    expect(await db.select().from(orgAssistantSources)).toMatchObject([
      { content: settings.source, revokedAt: null },
    ]);
  });
  it('revokes knowledge without the model, blocks stale replies, and preserves read-only conversation text', async () => {
    await change({ orgId, id, kind: 'assign', version: 1, target: { scope: 'organization' } });
    const answered = await run(2);
    await db.transaction((tx) =>
      finishAssistantTurn(
        tx,
        user,
        answered.orgAssistant,
        answered.turnId,
        'prior answer',
        'prior question',
      ),
    );
    const inflight = await run(2);
    const revoke = { kind: 'revokeSource', id, orgId, version: 2 } as const;
    await expect(change(revoke, user)).rejects.toThrow();
    await db
      .update(openrouterModelCatalog)
      .set({ enabled: false })
      .where(eq(openrouterModelCatalog.id, settings.model));
    await change(revoke);
    await db
      .update(openrouterModelCatalog)
      .set({ enabled: true })
      .where(eq(openrouterModelCatalog.id, settings.model));
    await expect(change(revoke)).rejects.toThrow();
    await expect(run(2)).rejects.toThrow();
    await expect(
      db.transaction((tx) =>
        finishAssistantTurn(
          tx,
          user,
          inflight.orgAssistant,
          inflight.turnId,
          'late answer',
          'question',
        ),
      ),
    ).rejects.toThrow();
    expect(await db.select().from(orgAssistantSources)).toMatchObject([
      { content: null, revokedAt: expect.any(Date) },
    ]);
    expect(await run(3)).toMatchObject({ source: undefined, history: [] });
    expect(await ownAssistantHistory(db, user)).toMatchObject([{ reply: 'prior answer' }]);
  });
  it.each(['before', 'after'])(
    'keeps the assistant and member history when the original creator account is deleted %s transfer',
    async (when) => {
      await org.assignManager({ userId: admin, orgId, role: 'admin' });
      const ownerMember = await org.getMemberByUser({ orgId, userId: owner });
      id = (await change({ kind: 'create', orgId, settings }, admin)).id;
      await change(
        { orgId, id, kind: 'assign', version: 1, target: { scope: 'organization' } },
        admin,
      );
      const answered = await run(2);
      await db.transaction((tx) =>
        finishAssistantTurn(
          tx,
          user,
          answered.orgAssistant,
          answered.turnId,
          'saved reply',
          'prior',
        ),
      );
      if (when === 'before') {
        await db.delete(users).where(eq(users.id, admin));
        // The approved text belongs to the organization. Losing its editor
        // freezes edits but does not delete the resource or other users' chats.
        expect((await run(2)).source).toBe(settings.source);
        await expect(change({ orgId, id, kind: 'edit', version: 2, settings })).rejects.toThrow();
        await expect(
          db.transaction((tx) => readAssistantSource(tx, admin, { orgId, id, version: 2 })),
        ).rejects.toThrow();
      }
      await change({
        orgId,
        id,
        kind: 'transfer',
        version: 2,
        editorId: ownerMember!.id,
        generation: ownerMember!.membershipGeneration,
      });
      if (when === 'after') await db.delete(users).where(eq(users.id, admin));
      expect((await run(3)).source).toBeUndefined();
      await change({
        orgId,
        id,
        kind: 'edit',
        version: 3,
        settings: { ...settings, source: 'Newly approved text' },
      });
      expect(await run(4)).toMatchObject({ source: 'Newly approved text', history: [] });
      expect(await ownAssistantHistory(db, user)).toMatchObject([{ reply: 'saved reply' }]);
    },
  );
  it('deduplicates overlaps, hides configuration and checks the final revocation at dispatch and completion', async () => {
    await expect(run(1)).rejects.toThrow();
    await change({ orgId, id, kind: 'assign', version: 1, target: { scope: 'organization' } });
    await change({ orgId, id, kind: 'assign', version: 2, target: { scope: 'team', teamId } });
    await change({
      orgId,
      id,
      kind: 'assign',
      version: 3,
      target: { scope: 'member', memberId, generation: 1 },
    });
    await expect(listAssigned(db, user)).resolves.toEqual([
      { orgId, id, model: settings.model, name: settings.name, version: 4 },
    ]);
    expect(await assistantLibrary(db, user, orgId)).toBeNull();
    const [a, b, c] = await db.select().from(orgAssistantAssignments);
    await change({ orgId, id, kind: 'unassign', version: 4, grantId: a.id });
    await change({ orgId, id, kind: 'unassign', version: 5, grantId: b.id });
    const pending = await run(6);
    expect(pending.source).toBe(settings.source);
    await change({ orgId, id, kind: 'unassign', version: 6, grantId: c.id });
    expect(await listAssigned(db, user)).toEqual([]);
    await expect(run(7)).rejects.toThrow();
    await expect(
      db.transaction((tx) => ensureAssistantAuthorization(tx, user, pending.orgAssistant)),
    ).rejects.toThrow();
    await expect(
      db.transaction((tx) =>
        finishAssistantTurn(tx, user, pending.orgAssistant, pending.turnId, 'answer', 'hi'),
      ),
    ).rejects.toThrow();
    expect(await ownAssistantHistory(db, user)).toEqual([]);
  });
  it('retains only own chat text after removal and rejects duplicate requests or stale generations', async () => {
    await change({
      orgId,
      id,
      kind: 'assign',
      version: 1,
      target: { scope: 'member', memberId, generation: 1 },
    });
    const requestId = randomUUID();
    const result = await run(2, requestId);
    await expect(run(2, requestId)).rejects.toThrow('ASSISTANT_REQUEST_USED');
    await db.transaction((tx) =>
      finishAssistantTurn(tx, user, result.orgAssistant, result.turnId, 'answer', 'hi'),
    );
    expect((await run(2)).history).toEqual([{ prompt: 'hi', reply: 'answer' }]);
    await db
      .update(organizationMembers)
      .set({ status: 'left' })
      .where(eq(organizationMembers.id, memberId));
    await expect(run(2)).rejects.toThrow();
    expect(await ownAssistantHistory(db, owner)).toEqual([]);
    expect(await ownAssistantHistory(db, user)).toEqual([
      {
        id: result.turnId,
        name: 'Helper',
        prompt: 'hi',
        reply: 'answer',
        createdAt: expect.any(Date),
      },
    ]);
    await db
      .update(organizationMembers)
      .set({ status: 'active', membershipGeneration: 2 })
      .where(eq(organizationMembers.id, memberId));
    await expect(run(2)).rejects.toThrow();
    await change({
      orgId,
      id,
      kind: 'assign',
      version: 2,
      target: { scope: 'member', memberId, generation: 2 },
    });
    expect((await run(3)).history).toEqual([]);
  });
  it('restricts cross-tenant grants, stale edits and unsupported models', async () => {
    const team = (await org.getDefaultTeam(otherId))!;
    await expect(
      change({ orgId, id, version: 1, kind: 'assign', target: { scope: 'team', teamId: team.id } }),
    ).rejects.toThrow();
    await expect(
      change({ orgId: otherId, id, version: 1, kind: 'disable' }, foreign),
    ).rejects.toThrow();
    await expect(change({ orgId, id, version: 1, kind: 'edit', settings }, user)).rejects.toThrow();
    await expect(
      change({ orgId, id, version: 1, kind: 'edit', settings: { ...settings, model: 'unknown' } }),
    ).rejects.toThrow();
    await change({ orgId, id, kind: 'assign', version: 1, target: { scope: 'organization' } });
    await expect(change({ orgId, id, kind: 'edit', version: 1, settings })).rejects.toThrow();
    await expect(run(2, randomUUID(), foreign)).rejects.toThrow();
    await db.delete(modelAccessRules).where(eq(modelAccessRules.modelId, settings.model));
    await expect(run(2)).rejects.toThrow();
    expect(await listAssigned(db, user)).toEqual([]);
  });
  it('enforces assignment shapes, tenant consistency and unique live grants in SQL', async () => {
    const assignment = { orgId, assistantId: id, grantedBy: memberId, scope: 'organization' };
    await expect(
      db.insert(orgAssistantAssignments).values({ ...assignment, orgId: otherId }),
    ).rejects.toThrow();
    await expect(
      db.insert(orgAssistantAssignments).values({ ...assignment, scope: 'member', memberId }),
    ).rejects.toThrow();
    await expect(
      db.insert(orgAssistantAssignments).values({ ...assignment, teamId }),
    ).rejects.toThrow();
    for (const target of [
      {},
      { scope: 'member', memberId, generation: 1 },
      { scope: 'team', teamId },
    ]) {
      const grant = { ...assignment, ...target };
      await db.insert(orgAssistantAssignments).values(grant);
      await expect(db.insert(orgAssistantAssignments).values(grant)).rejects.toThrow();
      await db.update(orgAssistantAssignments).set({ revokedAt: new Date() });
      await db.insert(orgAssistantAssignments).values(grant);
    }
  });
  it('preserves ownership, strips copied sources and freezes editing until owner transfer', async () => {
    const editor = await org.assignManager({ userId: admin, orgId, role: 'admin' });
    const original = await change({ orgId, kind: 'create', settings }, admin);
    const copy = await change(
      { orgId, id: original.id, version: 1, kind: 'duplicate', name: 'Copy' },
      admin,
    );
    expect(
      await db
        .select()
        .from(orgAssistantSources)
        .where(eq(orgAssistantSources.assistantId, copy.id)),
    ).toEqual([]);
    await db
      .update(organizationMembers)
      .set({ status: 'left' })
      .where(eq(organizationMembers.id, editor.id));
    await expect(
      change({ orgId, id: original.id, kind: 'edit', version: 1, settings }),
    ).rejects.toThrow();
    await db
      .update(organizationMembers)
      .set({ status: 'active', membershipGeneration: 2 })
      .where(eq(organizationMembers.id, editor.id));
    await expect(
      change({ orgId, id: original.id, kind: 'edit', version: 1, settings }, admin),
    ).rejects.toThrow();
    await change({
      orgId,
      id: original.id,
      kind: 'transfer',
      version: 1,
      editorId: editor.id,
      generation: 2,
    });
    expect(
      (await assistantLibrary(db, admin, orgId))?.assistants.find((c) => c.id === original.id)
        ?.settings,
    ).toMatchObject({ name: settings.name, instructions: settings.instructions });
    expect(
      (
        await db
          .select()
          .from(orgAssistantSources)
          .where(eq(orgAssistantSources.assistantId, original.id))
      )[0].content,
    ).toBeNull();
  });
  it('limits team editors to their own grants and lets them disable only their own in-scope assistants', async () => {
    const another = await org.createTeam({ orgId, name: 'Elsewhere' });
    await db
      .insert(organizationTeamAdmins)
      .values({ orgId, orgMemberId: memberId, generation: 1, appointedBy: owner, teamId });
    const mine = await change({ orgId, kind: 'create', settings }, user);
    const revision = { orgId, id: mine.id, version: 1 };
    await expect(
      change({ ...revision, kind: 'assign', target: { scope: 'team', teamId: another.id } }, user),
    ).rejects.toThrow();
    // §3.1: Team admin cannot disable another person's assistant.
    await expect(change({ orgId, id, version: 1, kind: 'disable' }, user)).rejects.toThrow();
    await change({ ...revision, kind: 'assign', target: { scope: 'team', teamId } }, user);
    const [grant] = await db.select().from(orgAssistantAssignments);
    await change({ ...revision, kind: 'unassign', version: 2, grantId: grant.id }, user);
    // §3.1: Team admin can disable an assistant they created while it stays in scope.
    await change({ ...revision, version: 3, kind: 'disable' }, user);
    const disabledRow = (await assistantLibrary(db, user, orgId))?.assistants.find(
      (c) => c.id === mine.id,
    );
    expect(disabledRow?.status).toBe('disabled');
    await change({ orgId, id, version: 1, kind: 'assign', target: { scope: 'team', teamId } });
    const [active] = await db
      .select()
      .from(orgAssistantAssignments)
      .where(eq(orgAssistantAssignments.assistantId, id));
    await expect(
      change({ orgId, id, version: 2, kind: 'unassign', grantId: active.id }, user),
    ).rejects.toThrow();
  });
  it('shows organization-wide assistants in team libraries without edit or revoke controls', async () => {
    await db
      .insert(organizationTeamAdmins)
      .values({ orgId, orgMemberId: memberId, generation: 1, appointedBy: owner, teamId });
    await change({ orgId, id, version: 1, kind: 'assign', target: { scope: 'organization' } });

    for (const scope of [teamId, undefined]) {
      const row = (await assistantLibrary(db, user, orgId, scope))?.assistants.find(
        (a) => a.id === id,
      );
      expect(row).toMatchObject({
        category: 'general',
        settings: null,
        grants: [{ canRevoke: false, scope: 'organization' }],
      });
    }

    const [grant] = await db.select().from(orgAssistantAssignments);
    await expect(
      change({ orgId, id, version: 2, kind: 'unassign', grantId: grant.id }, user),
    ).rejects.toThrow();
  });
  it('denies team editors knowledge review, revocation, and disablement when access expands beyond their scope', async () => {
    await db
      .insert(organizationTeamAdmins)
      .values({ orgId, orgMemberId: memberId, generation: 1, appointedBy: owner, teamId });
    const mine = await change({ orgId, kind: 'create', settings }, user);
    const key = { orgId, id: mine.id };
    const review = (version: number) =>
      db.transaction((tx) => readAssistantSource(tx, user, { ...key, version }));
    await expect(review(1)).resolves.toBe(settings.source);
    await change({ ...key, kind: 'assign', target: { scope: 'organization' }, version: 1 });
    await expect(review(2)).rejects.toThrow('ASSISTANT_UNAVAILABLE');
    await expect(change({ ...key, kind: 'revokeSource', version: 2 }, user)).rejects.toThrow(
      'ASSISTANT_UNAVAILABLE',
    );
    await expect(change({ ...key, kind: 'disable', version: 2 }, user)).rejects.toThrow(
      'ASSISTANT_UNAVAILABLE',
    );
    await change({ ...key, kind: 'revokeSource', version: 2 });
    expect(
      (
        await db.transaction((tx) =>
          beginAssistantTurn(tx, user, {
            ...key,
            version: 3,
            requestId: randomUUID(),
            prompt: 'Hi',
          }),
        )
      ).source,
    ).toBeUndefined();
  });
  it('revalidates invitation targets and invalidates runs after disablement', async () => {
    await expect(
      db.transaction((tx) => validateInvitedAssistants(tx, otherId, foreign, [id])),
    ).rejects.toThrow();
    await db.transaction((tx) => assignInvitedAssistants(tx, orgId, owner, memberId, 1, [id]));
    await run(1);
    await change({ orgId, id, version: 1, kind: 'disable' });
    await expect(run(2)).rejects.toThrow();
    await expect(
      db.transaction((tx) => assignInvitedAssistants(tx, orgId, owner, memberId, 1, [id])),
    ).rejects.toThrow();
  });
});

it('binds assistant, payer and selected model at the ledger boundary and rolls back a revoked reservation', async () => {
  const [budget] = await db
    .insert(memberBudgets)
    .values({ orgId, orgMemberId: memberId, periodAmountMicroUsd: 1_000_000 })
    .returning();
  await change({ orgId, id, kind: 'assign', version: 1, target: { scope: 'team', teamId } });
  const { orgAssistant } = await run(2);
  const ledger = new AicoUsageLedgerModel(db);
  const params: PlaceHoldParams = {
    subject: { orgId, orgMemberId: memberId, budgetId: budget.id, userId: user, type: 'budget' },
    orgAssistant,
    billingSource: 'organization',
    captureAttribution: true,
    operation: 'chat',
    estInputTokens: 300,
    holdRawMicroUsd: 1000,
    maxOpenHolds: 4,
    maxOutputTokens: 4000,
    modelId: settings.model,
    pricedModelId: settings.model,
    multiplierBp: 10000,
    modelMultiplierBp: 10000,
    ttlSeconds: 900,
  };
  await expect(ledger.placeHold({ ...params, requestedModelId: 'other' })).rejects.toThrow(
    'ASSISTANT_UNAVAILABLE',
  );
  await expect(
    ledger.placeHold({ ...params, orgAssistant: { ...orgAssistant, generation: 2 } }),
  ).rejects.toThrow('ASSISTANT_UNAVAILABLE');
  const accepted = await ledger.placeHold(params);
  if (!accepted.ok) throw new Error('expected hold');
  await change({ orgId, id, version: 2, kind: 'disable' });
  await expect(ledger.placeHold(params)).rejects.toThrow('ASSISTANT_UNAVAILABLE');
  expect(await db.select().from(usageHolds)).toHaveLength(1);
  await ledger.settleHold(accepted.holdId, { reason: 'usage', chargedRawMicroUsd: 100 });
  expect(await db.select().from(usageLogs)).toMatchObject([
    { assistantId: id, assistantVersion: 2, workCategory: 'general', orgId, orgMemberId: memberId },
  ]);
  const [after] = await db.select().from(memberBudgets);
  expect(after).toMatchObject({ heldMicroUsd: 0, openHolds: 0, settledUsageMicroUsd: 100 });
});
