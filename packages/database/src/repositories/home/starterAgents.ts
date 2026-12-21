import { legacyStarterAgents, starterAgents } from '@lobechat/builtin-agents/starters';
import { INBOX_SESSION_ID } from '@lobechat/const';
import { and, asc, eq, inArray, isNull, ne, notExists, sql } from 'drizzle-orm';

import { AgentModel } from '../../models/agent';
import { agents, agentsFiles, agentsKnowledgeBases, users } from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import { buildWorkspaceWhere } from '../../utils/workspace';

/** Original copies have random slugs. Match their complete profile and only
 * update the original row so topics, pins and groups keep the same agent ID. */
const upgradePersonalStarters = async (db: LobeChatDatabase, userId: string) => {
  const personal = buildWorkspaceWhere({ userId }, agents);
  const copies = await db
    .select({
      avatar: agents.avatar,
      description: agents.description,
      id: agents.id,
      systemRole: agents.systemRole,
      title: agents.title,
    })
    .from(agents)
    .where(
      and(
        personal,
        inArray(
          agents.avatar,
          legacyStarterAgents.map((agent) => agent.avatar),
        ),
        ne(agents.slug, INBOX_SESSION_ID),
        eq(agents.virtual, false),
        isNull(agents.name),
        isNull(agents.marketIdentifier),
        isNull(agents.editorData),
        isNull(agents.profile),
        isNull(agents.backgroundColor),
        isNull(agents.provider),
        isNull(agents.model),
        isNull(agents.agencyConfig),
        isNull(agents.chatConfig),
        isNull(agents.fewShots),
        isNull(agents.tts),
        isNull(agents.metadata),
        isNull(agents.societyId),
        isNull(agents.clientId),
        eq(agents.tags, []),
        eq(agents.params, {}),
        // Freeze the v1 tool selection even if getNewAgentPlugins changes
        // before an infrequent user next opens their personal sidebar.
        eq(agents.plugins, [
          { identifier: 'lobe-image-generation', mode: 'auto' },
          { identifier: 'lobe-video-generation', mode: 'auto' },
          { identifier: 'lobe-agent-documents', mode: 'auto' },
          { identifier: 'lobe-agent', mode: 'auto' },
        ]),
        // Mounting a file or knowledge base leaves the profile row unchanged.
        // Even a disabled mount is a user customization.
        notExists(
          db
            .select({ id: agentsFiles.agentId })
            .from(agentsFiles)
            .where(
              and(eq(agentsFiles.agentId, agents.id), buildWorkspaceWhere({ userId }, agentsFiles)),
            ),
        ),
        notExists(
          db
            .select({ id: agentsKnowledgeBases.agentId })
            .from(agentsKnowledgeBases)
            .where(
              and(
                eq(agentsKnowledgeBases.agentId, agents.id),
                buildWorkspaceWhere({ userId }, agentsKnowledgeBases),
              ),
            ),
        ),
        isNull(agents.openingMessage),
        sql`coalesce(cardinality(${agents.openingQuestions}), 0) = 0`,
      ),
    )
    .orderBy(asc(agents.createdAt))
    .for('update');

  for (const old of legacyStarterAgents) {
    const copy = copies.find(
      (item) =>
        item.avatar === old.avatar &&
        item.title === old.title &&
        item.description === old.description &&
        item.systemRole === old.systemRole,
    );
    // A missing match may be a personal edit or deletion. Never recreate it.
    if (!copy) continue;
    const replacement = starterAgents.find((item) => item.avatar === old.avatar);
    if (!replacement) throw new Error('Missing replacement starter profile');
    await db
      .update(agents)
      .set({
        description: replacement.description,
        systemRole: replacement.systemRole,
        title: replacement.title,
      })
      .where(and(personal, eq(agents.id, copy.id)));
  }
};

export const ensurePersonalStarters = async (db: LobeChatDatabase, userId: string) => {
  const pending = and(
    eq(users.id, userId),
    sql`${users.preference} ->> 'starterAgentsVersion' is null`,
  );

  // Keep normal sidebar refreshes read-only. Recheck under the user lock so
  // concurrent requests cannot seed twice or turn a first install into an upgrade.
  const [pendingUser] = await db.select({ id: users.id }).from(users).where(pending);
  if (!pendingUser) return;
  await db.transaction(async (tx) => {
    const [user] = await tx
      .select({
        installed: sql<boolean>`${users.preference} ->> 'starterAgentsInstalled' = 'true'`,
      })
      .from(users)
      .where(pending)
      .for('update');
    if (!user) return;

    if (user.installed) {
      await upgradePersonalStarters(tx as LobeChatDatabase, userId);
    } else {
      await new AgentModel(tx as LobeChatDatabase, userId).batchCreate(starterAgents);
    }
    // Keep the original marker too, so older servers do not reinstall v1.
    await tx
      .update(users)
      .set({
        preference: sql`coalesce(${users.preference}, '{}'::jsonb) || '{"starterAgentsInstalled":true,"starterAgentsVersion":2}'::jsonb`,
      })
      .where(eq(users.id, userId));
  });
};
