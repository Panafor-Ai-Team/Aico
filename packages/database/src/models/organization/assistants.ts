import { isCvcModelId } from '@lobechat/business-const';
import { and, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';

import {
  orgAssistantAssignments as grants,
  orgAssistants as assistants,
  orgAssistantSources as sources,
  orgAssistantTurns as turns,
} from '../../schemas/aico/assistants';
import {
  modelAccessRules,
  openrouterModelCatalog as catalog,
  organizationMembers as members,
  organizations,
  organizationTeams as teams,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '../../type';
import { resolveTeamModelIds } from '../../utils/teamModelDefaults';
import { audit, readWorkspaceScope, requireManager, type WorkspaceScope } from './governance';

export type OrgAssistantContext = {
  model: string;
  id: string;
  version: number;
  category: string;
  orgId: string;
  memberId: string;
  generation: number;
};

const allowedCatalog = and(
  eq(catalog.type, 'chat'),
  eq(catalog.enabled, true),
  sql`${catalog.payload}->>'removedAt' IS NULL`,
);

export const assistantModels = async (db: LobeChatDatabase) =>
  (await db.select({ id: catalog.id }).from(catalog).where(allowedCatalog).orderBy(catalog.id))
    .map((m) => m.id)
    .filter(isCvcModelId);

const eligibleModels = async (db: LobeChatDatabase, orgId: string, actor: WorkspaceScope) => {
  if (!actor.teamId) return [];
  const rules = await db
    .select({ model: modelAccessRules.modelId, isDefault: teams.isDefault })
    .from(teams)
    .innerJoin(
      modelAccessRules,
      and(
        eq(modelAccessRules.orgId, orgId),
        eq(modelAccessRules.teamId, teams.id),
        eq(modelAccessRules.scope, 'team'),
      ),
    )
    .where(and(eq(teams.orgId, orgId), eq(teams.id, actor.teamId), isNull(teams.archivedAt)));
  if (!rules.length) return [];
  const allowed = new Set(
    resolveTeamModelIds(
      rules[0].isDefault,
      rules.map((r) => r.model),
    ),
  );
  return (await assistantModels(db)).filter((id) => allowed.has(id));
};

const assigned = (actor: WorkspaceScope) =>
  and(
    eq(grants.orgId, assistants.orgId),
    eq(grants.assistantId, assistants.id),
    isNull(grants.revokedAt),
    or(
      eq(grants.scope, 'organization'),
      actor.teamId ? and(eq(grants.scope, 'team'), eq(grants.teamId, actor.teamId)) : undefined,
      and(
        eq(grants.scope, 'member'),
        eq(grants.memberId, actor.id),
        eq(grants.generation, actor.generation),
      ),
    ),
  );

export async function listAssigned(db: LobeChatDatabase, userId: string, orgId?: string) {
  const [active] = await db
    .select({ orgId: members.orgId })
    .from(members)
    .innerJoin(
      organizations,
      and(eq(organizations.id, members.orgId), eq(organizations.status, 'active')),
    )
    .where(
      and(
        eq(members.userId, userId),
        eq(members.status, 'active'),
        orgId ? eq(members.orgId, orgId) : undefined,
      ),
    );
  if (!active) return [];
  const actor = await readWorkspaceScope(db, active.orgId, userId);
  const models = await eligibleModels(db, active.orgId, actor);
  if (!models.length) return [];
  return db
    .selectDistinct({
      id: assistants.id,
      name: assistants.name,
      version: assistants.version,
      orgId: assistants.orgId,
      model: assistants.model,
    })
    .from(assistants)
    .innerJoin(grants, assigned(actor))
    .where(
      and(
        eq(assistants.orgId, active.orgId),
        eq(assistants.status, 'active'),
        inArray(assistants.model, models),
      ),
    )
    .orderBy(assistants.name);
}

// Called at preparation and again at hold creation. Never acquire the admin
// advisory lock after locking a budget. Writers take the assistant row lock
// before changing any grant or source, so the next statement sees revocations.
async function resolveAssistant(
  tx: Transaction,
  userId: string,
  input: { orgId: string; id: string; version: number },
) {
  const { orgId, id, version } = input;
  const [config] = await tx
    .select()
    .from(assistants)
    .where(
      and(
        eq(assistants.orgId, orgId),
        eq(assistants.id, id),
        eq(assistants.status, 'active'),
        eq(assistants.version, version),
      ),
    )
    .for('share');
  if (!config) throw new Error('ASSISTANT_UNAVAILABLE');
  const actor = await readWorkspaceScope(tx, orgId, userId);
  const [grant] = await tx
    .select({ id: grants.id })
    .from(assistants)
    .innerJoin(grants, assigned(actor))
    .where(and(eq(assistants.orgId, orgId), eq(assistants.id, id)))
    .limit(1);
  if (!grant || !(await eligibleModels(tx, orgId, actor)).includes(config.model))
    throw new Error('ASSISTANT_UNAVAILABLE');
  return { actor, config };
}

export async function ensureAssistantAuthorization(
  tx: Transaction,
  userId: string,
  context: OrgAssistantContext,
) {
  const { actor, config } = await resolveAssistant(tx, userId, context);
  if (
    actor.id !== context.memberId ||
    actor.generation !== context.generation ||
    config.model !== context.model ||
    config.category !== context.category
  )
    throw new Error('ASSISTANT_UNAVAILABLE');
}

// Internal only. Callers must already hold the assistant lock and have
// verified the current editor or assignment for this exact version.
export async function activeAssistantReference(
  tx: Transaction,
  config: typeof assistants.$inferSelect,
) {
  const [source] = await tx
    .select({ content: sources.content })
    .from(sources)
    .where(
      and(
        eq(sources.orgId, config.orgId),
        eq(sources.assistantId, config.id),
        eq(sources.authorId, config.editorId),
        lte(sources.version, config.version),
        isNull(sources.revokedAt),
      ),
    );
  return source?.content;
}

export async function beginAssistantTurn(
  tx: Transaction,
  userId: string,
  input: {
    orgId: string;
    id: string;
    version: number;
    requestId: string;
    prompt: string;
  },
) {
  const { actor, config } = await resolveAssistant(tx, userId, input);
  const { orgId, id: assistantId, version, requestId } = input;
  const { id: memberId, generation } = actor;
  const [turn] = await tx
    .insert(turns)
    .values({
      orgId,
      assistantId,
      version,
      requestId,
      prompt: '',
      userId,
      memberId,
      generation,
      name: config.name,
    })
    .onConflictDoNothing()
    .returning({ id: turns.id });
  if (!turn) throw new Error('ASSISTANT_REQUEST_USED');
  const source = await activeAssistantReference(tx, config);
  const history = await tx
    .select({ prompt: turns.prompt, reply: turns.reply })
    .from(turns)
    .where(
      and(
        eq(turns.userId, userId),
        eq(turns.orgId, orgId),
        eq(turns.assistantId, assistantId),
        eq(turns.memberId, memberId),
        eq(turns.generation, generation),
        eq(turns.version, version),
        isNotNull(turns.reply),
      ),
    )
    .orderBy(desc(turns.createdAt))
    .limit(4);
  return {
    turnId: turn.id,
    history: history.reverse(),
    instructions: config.instructions,
    source,
    model: config.model,
    orgAssistant: {
      model: config.model,
      orgId,
      id: assistantId,
      version,
      category: config.category,
      memberId,
      generation,
    },
  };
}

export async function finishAssistantTurn(
  tx: Transaction,
  userId: string,
  context: OrgAssistantContext,
  turnId: string,
  reply: string,
  prompt: string,
) {
  await ensureAssistantAuthorization(tx, userId, context);
  const [saved] = await tx
    .update(turns)
    .set({ prompt, reply })
    .where(
      and(
        eq(turns.id, turnId),
        eq(turns.orgId, context.orgId),
        eq(turns.userId, userId),
        eq(turns.memberId, context.memberId),
        eq(turns.generation, context.generation),
        eq(turns.assistantId, context.id),
        eq(turns.version, context.version),
        isNull(turns.reply),
      ),
    )
    .returning({ id: turns.id });
  if (!saved) throw new Error('ASSISTANT_UNAVAILABLE');
}

// Retained plain text belongs to its author. Do not join live configuration,
// knowledge, member or team metadata into this read-only path.
export function ownAssistantHistory(
  db: LobeChatDatabase,
  userId: string,
  assistantId?: string,
  offset = 0,
) {
  return db
    .select({
      id: turns.id,
      name: turns.name,
      createdAt: turns.createdAt,
      prompt: turns.prompt,
      reply: turns.reply,
    })
    .from(turns)
    .where(
      and(
        eq(turns.userId, userId),
        isNotNull(turns.reply),
        assistantId ? eq(turns.assistantId, assistantId) : undefined,
      ),
    )
    .orderBy(desc(turns.createdAt), desc(turns.id))
    .limit(20)
    .offset(offset);
}

export async function validateInvitedAssistants(
  tx: Transaction,
  orgId: string,
  inviterUserId: string,
  assistantIds?: string[] | null,
) {
  if (!assistantIds?.length) return;
  const actor = await readWorkspaceScope(tx, orgId, inviterUserId);
  requireManager(actor);
  const eligible = await tx
    .select({ id: assistants.id })
    .from(assistants)
    .where(
      and(
        eq(assistants.orgId, orgId),
        eq(assistants.status, 'active'),
        inArray(assistants.id, assistantIds),
      ),
    )
    .orderBy(assistants.id)
    .for('share');
  if (eligible.length !== assistantIds.length) throw new Error('ASSISTANT_UNAVAILABLE');
  return actor;
}

export async function assignInvitedAssistants(
  tx: Transaction,
  orgId: string,
  inviterUserId: string,
  memberId: string,
  generation: number,
  assistantIds?: string[] | null,
) {
  if (!assistantIds?.length) return;
  const actor = await validateInvitedAssistants(tx, orgId, inviterUserId, assistantIds);
  const [recipient] = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.id, memberId),
        eq(members.orgId, orgId),
        eq(members.status, 'active'),
        eq(members.membershipGeneration, generation),
      ),
    );
  if (!actor || !recipient) throw new Error('ASSISTANT_UNAVAILABLE');
  await tx.insert(grants).values(
    assistantIds.map((assistantId) => ({
      orgId,
      assistantId,
      memberId,
      generation,
      grantedBy: actor.id,
      scope: 'member',
    })),
  );
  for (const id of assistantIds) await audit(tx, orgId, actor.id, 'assistant.assign', id);
}
