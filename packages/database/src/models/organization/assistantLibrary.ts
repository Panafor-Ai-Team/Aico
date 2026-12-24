import { validAssistantSource } from '@lobechat/utils/orgAssistantSource';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';

import {
  orgAssistantAssignments as grants,
  orgAssistants as assistants,
  orgAssistantSources as sources,
} from '../../schemas/aico/assistants';
import {
  organizationMembers as members,
  organizationTeams as teams,
} from '../../schemas/aicoOrganization';
import { users } from '../../schemas/user';
import type { LobeChatDatabase, Transaction } from '../../type';
import { activeAssistantReference, assistantModels } from './assistants';
import { audit, readWorkspaceScope, requireManager, type WorkspaceScope } from './governance';
import { lockAdministration, lockOrganization } from './teamLifecycle';

type Config = typeof assistants.$inferSelect;
type Grant = typeof grants.$inferSelect;
type Target =
  | { scope: 'organization' }
  | { scope: 'team'; teamId: string }
  | { scope: 'member'; memberId: string; generation: number };
type Settings = Pick<Config, 'name' | 'instructions' | 'model' | 'category' | 'template'> & {
  source: string;
  sourceApproved?: boolean;
};
type Revision = { id: string; version: number };
export type AssistantChange = { orgId: string } & (
  | { kind: 'create'; settings: Settings }
  | (Revision &
      (
        | { kind: 'edit'; settings: Settings }
        | { kind: 'disable' }
        | { kind: 'revokeSource' }
        | { kind: 'duplicate'; name: string }
        | { kind: 'transfer'; editorId: string; generation: number }
        | { kind: 'assign'; target: Target }
        | { kind: 'unassign'; grantId: string }
      ))
);

const sameEditor = (actor: WorkspaceScope, c: Config) =>
  actor.id === c.editorId && actor.generation === c.editorGeneration;
const manages = (actor: WorkspaceScope, g: Grant) =>
  actor.manager || (g.scope === 'team' && !!g.teamId && actor.managedTeamIds.includes(g.teamId));
const mayEdit = (actor: WorkspaceScope, c: Config, live: Grant[]) =>
  c.status === 'active' &&
  sameEditor(actor, c) &&
  (actor.manager || (actor.managedTeamIds.length > 0 && live.every((g) => manages(actor, g))));

const memberWhere = (orgId: string, id: string, generation: number) =>
  and(
    eq(members.orgId, orgId),
    eq(members.id, id),
    eq(members.status, 'active'),
    eq(members.membershipGeneration, generation),
  );
const liveGrants = (orgId: string) => and(eq(grants.orgId, orgId), isNull(grants.revokedAt));

export async function assistantLibrary(
  db: LobeChatDatabase,
  userId: string,
  orgId: string,
  teamId?: string,
) {
  const actor = await readWorkspaceScope(db, orgId, userId);
  if (!actor.manager && !actor.managedTeamIds.length) return null;
  const teamOptions = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(
      and(
        eq(teams.orgId, orgId),
        isNull(teams.archivedAt),
        actor.manager ? undefined : inArray(teams.id, actor.managedTeamIds),
      ),
    )
    .orderBy(teams.name);
  if (teamId && !teamOptions.some((t) => t.id === teamId)) throw new Error('ASSISTANT_UNAVAILABLE');
  const memberOptions = actor.manager
    ? await db
        .select({
          id: members.id,
          name: users.fullName,
          username: users.username,
          generation: members.membershipGeneration,
          role: members.role,
        })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.orgId, orgId), eq(members.status, 'active')))
        .orderBy(users.fullName)
    : [];
  const targets = await db.select().from(grants).where(liveGrants(orgId));
  // Organization-wide grants belong to every team's context; team grants only
  // to teams this actor administers.
  const scopedIds = targets
    .filter(
      (g) => g.scope === 'organization' || (g.teamId && actor.managedTeamIds.includes(g.teamId)),
    )
    .map((g) => g.assistantId);
  const rows = await db
    .select()
    .from(assistants)
    .where(
      and(
        eq(assistants.orgId, orgId),
        actor.manager
          ? undefined
          : or(
              and(
                eq(assistants.editorId, actor.id),
                eq(assistants.editorGeneration, actor.generation),
              ),
              inArray(assistants.id, [...new Set(scopedIds)]),
            ),
      ),
    )
    .orderBy(assistants.name);
  const editable = rows.filter((c) =>
    mayEdit(
      actor,
      c,
      targets.filter((g) => g.assistantId === c.id),
    ),
  );
  // A library response is cached on the client. Never put reference
  // material in it, even for an editor. Read it only on explicit review.
  const reviewable = actor.manager ? rows : editable;
  const knowledge = reviewable.length
    ? await db
        .select({ id: sources.assistantId })
        .from(sources)
        .where(
          and(
            eq(sources.orgId, orgId),
            isNull(sources.revokedAt),
            inArray(
              sources.assistantId,
              reviewable.map((c) => c.id),
            ),
          ),
        )
    : [];
  const hasSource = new Set(knowledge.map((s) => s.id));
  return {
    manager: actor.manager,
    owner: actor.role === 'owner',
    members: memberOptions,
    models: await assistantModels(db),
    teams: teamOptions.filter((t) => !teamId || teamId === t.id),
    assistants: rows.flatMap((c) => {
      const live = targets.filter((g) => g.assistantId === c.id);
      const visible = live.filter(
        (g) =>
          (!teamId || g.scope === 'organization' || teamId === g.teamId) &&
          (g.scope === 'organization' || manages(actor, g)),
      );
      if (teamId && !visible.length && !editable.includes(c)) return [];
      return [
        {
          id: c.id,
          name: c.name,
          version: c.version,
          status: c.status,
          category: c.category,
          editorId: actor.manager ? c.editorId : null,
          editorGeneration: actor.manager ? c.editorGeneration : null,
          grants: visible.map((g) => ({
            id: g.id,
            scope: g.scope,
            teamId: g.teamId,
            memberId: g.memberId,
            generation: g.generation,
            canRevoke:
              manages(actor, g) &&
              (actor.manager || sameEditor(actor, c)) &&
              (!teamId || g.scope !== 'organization'),
          })),
          hasSource: hasSource.has(c.id),
          settings: editable.includes(c)
            ? {
                name: c.name,
                instructions: c.instructions,
                model: c.model,
                category: c.category,
                template: c.template,
              }
            : null,
        },
      ];
    }),
  };
}

export async function readAssistantSource(
  tx: Transaction,
  userId: string,
  { orgId, id, version }: Revision & { orgId: string },
) {
  await lockAdministration(tx, orgId);
  const actor = await readWorkspaceScope(tx, orgId, userId);
  const [config] = await tx
    .select()
    .from(assistants)
    .where(and(eq(assistants.orgId, orgId), eq(assistants.id, id), eq(assistants.version, version)))
    .for('share');
  if (!config || !sameEditor(actor, config)) throw new Error('ASSISTANT_UNAVAILABLE');
  const live = await tx
    .select()
    .from(grants)
    .where(and(liveGrants(orgId), eq(grants.assistantId, id)));
  if (!mayEdit(actor, config, live)) throw new Error('ASSISTANT_UNAVAILABLE');
  const content = await activeAssistantReference(tx, config);
  if (!content) throw new Error('ASSISTANT_UNAVAILABLE');
  return content;
}

function checkedSettings(settings: Settings) {
  const { source, sourceApproved, ...values } = settings;
  if (!validAssistantSource(source) || (source && (!source.trim() || sourceApproved !== true)))
    throw new Error('INVALID_ASSISTANT_SOURCE');
  return { values, source };
}

export async function memberAssistantHistory(
  db: LobeChatDatabase,
  userId: string,
  orgId: string,
  memberId: string,
) {
  requireManager(await readWorkspaceScope(db, orgId, userId));
  return db
    .select({
      id: grants.id,
      name: assistants.name,
      createdAt: grants.createdAt,
      revokedAt: grants.revokedAt,
    })
    .from(grants)
    .innerJoin(assistants, and(eq(assistants.orgId, orgId), eq(assistants.id, grants.assistantId)))
    .where(and(eq(grants.orgId, orgId), eq(grants.memberId, memberId), eq(grants.scope, 'member')))
    .orderBy(desc(grants.createdAt));
}

async function create(tx: Transaction, orgId: string, actor: WorkspaceScope, settings: Settings) {
  const { source, values } = checkedSettings(settings);
  if (!(await assistantModels(tx)).includes(values.model))
    throw new Error('ASSISTANT_MODEL_UNAVAILABLE');
  const [assistant] = await tx
    .insert(assistants)
    .values({
      ...values,
      orgId,
      creatorId: actor.id,
      creatorGeneration: actor.generation,
      editorId: actor.id,
      editorGeneration: actor.generation,
    })
    .returning({ id: assistants.id });
  if (source)
    await tx.insert(sources).values({
      orgId,
      assistantId: assistant.id,
      version: 1,
      authorId: actor.id,
      content: source,
    });
  if (source) await audit(tx, orgId, actor.id, 'assistant.source.grant', assistant.id);
  return assistant.id;
}

async function assign(
  tx: Transaction,
  orgId: string,
  actor: WorkspaceScope,
  assistantId: string,
  target: Target,
) {
  if (target.scope === 'team') {
    if (!actor.manager && !actor.managedTeamIds.includes(target.teamId))
      throw new Error('ASSISTANT_UNAVAILABLE');
  } else {
    requireManager(actor);
    if (target.scope === 'member') {
      const [member] = await tx
        .select({ id: members.id })
        .from(members)
        .where(memberWhere(orgId, target.memberId, target.generation))
        .for('share');
      if (!member) throw new Error('ASSISTANT_UNAVAILABLE');
    }
  }
  const [grant] = await tx
    .insert(grants)
    .values({ orgId, assistantId, grantedBy: actor.id, ...target })
    .onConflictDoNothing()
    .returning({ id: grants.id });
  if (!grant) throw new Error('ASSISTANT_ALREADY_ASSIGNED');
}

export async function changeAssistant(tx: Transaction, userId: string, input: AssistantChange) {
  const { orgId, kind } = input;
  await lockAdministration(tx, orgId);
  if (kind === 'assign' && input.target.scope === 'team') {
    const [team] = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(
        and(eq(teams.orgId, orgId), eq(teams.id, input.target.teamId), isNull(teams.archivedAt)),
      )
      .for('share');
    if (!team) throw new Error('ASSISTANT_UNAVAILABLE');
  }
  await lockOrganization(tx, orgId);
  const actor = await readWorkspaceScope(tx, orgId, userId);
  if (!actor.manager && !actor.managedTeamIds.length) throw new Error('ASSISTANT_UNAVAILABLE');
  if (kind === 'create') {
    const id = await create(tx, orgId, actor, input.settings);
    await audit(tx, orgId, actor.id, 'assistant.create', id);
    return { id };
  }
  const { id, version } = input;
  const where = and(
    eq(assistants.orgId, orgId),
    eq(assistants.id, id),
    eq(assistants.version, version),
    eq(assistants.status, 'active'),
  );
  const [c] = await tx.select().from(assistants).where(where).for('update');
  if (!c) throw new Error('ASSISTANT_UNAVAILABLE');
  const live = await tx
    .select()
    .from(grants)
    .where(and(liveGrants(orgId), eq(grants.assistantId, id)));
  const editable = mayEdit(actor, c, live);
  let teamId: string | null = null;
  const patch: Partial<Config> = { version: version + 1, updatedAt: new Date() };
  switch (kind) {
    case 'duplicate': {
      if (!editable) throw new Error('ASSISTANT_UNAVAILABLE');
      const copy = await create(tx, orgId, actor, {
        name: input.name,
        instructions: c.instructions,
        model: c.model,
        template: c.template,
        category: c.category,
        source: '',
      });
      await audit(tx, orgId, actor.id, 'assistant.duplicate', copy);
      return { id: copy };
    }
    case 'edit': {
      if (!editable) throw new Error('ASSISTANT_UNAVAILABLE');
      if (!(await assistantModels(tx)).includes(input.settings.model))
        throw new Error('ASSISTANT_MODEL_UNAVAILABLE');
      const { values } = checkedSettings(input.settings);
      Object.assign(patch, values);
      break;
    }
    case 'revokeSource': {
      // Removing knowledge must remain possible when the editor has left
      // or the selected model has become unavailable.
      if (!actor.manager && !editable) throw new Error('ASSISTANT_UNAVAILABLE');
      break;
    }
    case 'transfer': {
      if (actor.role !== 'owner') throw new Error('ASSISTANT_UNAVAILABLE');
      const [editor] = await tx
        .select({ role: members.role })
        .from(members)
        .where(memberWhere(orgId, input.editorId, input.generation))
        .for('share');
      if (!editor || !['owner', 'admin'].includes(editor.role))
        throw new Error('ASSISTANT_UNAVAILABLE');
      patch.editorId = input.editorId;
      patch.editorGeneration = input.generation;
      break;
    }
    case 'disable': {
      // §3.1: Org managers can disable any org assistant; team admins can disable
      // only assistants they currently edit whose grants remain inside their managed teams.
      if (!actor.manager && !editable) throw new Error('ASSISTANT_UNAVAILABLE');
      patch.status = 'disabled';
      await tx
        .update(grants)
        .set({ revokedAt: new Date() })
        .where(and(liveGrants(orgId), eq(grants.assistantId, id)));
      break;
    }
    case 'assign': {
      if (!actor.manager && !editable) throw new Error('ASSISTANT_UNAVAILABLE');
      await assign(tx, orgId, actor, id, input.target);
      teamId = input.target.scope === 'team' ? input.target.teamId : null;
      break;
    }
    case 'unassign': {
      const grant = live.find((g) => g.id === input.grantId);
      if (!grant || !manages(actor, grant) || (!actor.manager && !sameEditor(actor, c)))
        throw new Error('ASSISTANT_UNAVAILABLE');
      teamId = grant.teamId;
      await tx
        .update(grants)
        .set({ revokedAt: new Date() })
        .where(and(liveGrants(orgId), eq(grants.id, grant.id)));
      break;
    }
  }
  // Preserve grant provenance when an unrelated edit leaves the text intact.
  const replaceSource =
    kind === 'edit' && input.settings.source !== ((await activeAssistantReference(tx, c)) ?? '');
  if (replaceSource || kind === 'disable' || kind === 'transfer' || kind === 'revokeSource') {
    // Transfer requires an explicit fresh grant by the new editor. Never
    // implicitly move a previous editor's knowledge or retain the removed text.
    const revoked = await tx
      .update(sources)
      .set({ content: null, revokedAt: new Date() })
      .where(and(eq(sources.orgId, orgId), eq(sources.assistantId, id), isNull(sources.revokedAt)))
      .returning({ id: sources.id });
    if (revoked.length) await audit(tx, orgId, actor.id, 'assistant.source.revoke', id);
    else if (kind === 'revokeSource') throw new Error('ASSISTANT_UNAVAILABLE');
    if (kind === 'edit' && input.settings.source) {
      await tx.insert(sources).values({
        orgId,
        assistantId: id,
        version: version + 1,
        authorId: actor.id,
        content: input.settings.source,
      });
      await audit(tx, orgId, actor.id, 'assistant.source.grant', id);
    }
  }
  await tx.update(assistants).set(patch).where(where);
  await audit(tx, orgId, actor.id, 'assistant.' + kind, id, teamId);
  return { id };
}
