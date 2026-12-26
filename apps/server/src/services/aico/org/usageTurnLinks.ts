import { sql } from 'drizzle-orm';

import type { LobeChatDatabase } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import { linkDeadline, sameDay } from './classifierClock';
import { configuredClassifier } from './orgAiProvider';

interface BoundTurn {
  holdId: string;
  orgId: string;
  orgMemberId: string;
  turnId: string;
  userId: string;
}

// Resolve the persisted source of the server-created operation, never a client
// message ID. Each new turn seals its own segment, so missing earlier turns
// (including personal ones) cannot silently bridge payer boundaries.
export async function linkOrganizationTurn(db: LobeChatDatabase, turn: BoundTurn) {
  if (
    !aicoEnv.AICO_ORG_WORKSPACE ||
    !aicoEnv.AICO_ORG_USAGE_ATTRIBUTION ||
    !aicoEnv.AICO_ORG_REPORTS_ENABLED ||
    !aicoEnv.AICO_ORG_CLASSIFIER_MODEL_ENABLED ||
    !aicoEnv.AICO_ORG_CLASSIFIER_ENABLED ||
    !configuredClassifier()
  )
    return;
  await db.execute(sql`
   INSERT INTO org_usage_turn_links
   (operation_id,org_id,org_member_id,generation,topic_id,turn_id,message_id,source_revision,segment_id,expires_at)
   SELECT e.operation_id,e.org_id,e.org_member_id,e.member_generation,a.topic_id,a.id,m.id,m.updated_at,
          a.id,${linkDeadline}
   FROM org_usage_events e
   JOIN usage_holds h ON h.id=e.hold_id AND h.org_id=e.org_id AND h.org_member_id=e.org_member_id
    AND h.member_generation=e.member_generation AND h.user_id=${turn.userId} AND h.billing_source='organization'
    AND h.mode='enforce' AND h.subject_type='budget' AND h.operation='chat'
    AND h.budget_id=e.budget_id AND h.budget_epoch=e.budget_epoch
   JOIN organization_members member ON member.id=e.org_member_id AND member.org_id=e.org_id
    AND member.membership_generation=e.member_generation AND member.user_id=h.user_id AND member.status='active'
   JOIN organizations o ON o.id=e.org_id AND o.status='active'
   JOIN agent_operations a ON a.id=${turn.turnId} AND a.user_id=h.user_id
    AND a.model_runtime_config->'aicoBilling'->>'source'='organization'
    AND a.model_runtime_config->'aicoBilling'->>'organizationId'=e.org_id
    AND a.model_runtime_config->'aicoFreshTurn'='true'::jsonb
    AND a.trigger='chat' AND a.workspace_id IS NULL AND a.thread_id IS NULL
    AND a.parent_operation_id IS NULL AND a.task_id IS NULL AND a.chat_group_id IS NULL
   JOIN topics t ON t.id=a.topic_id AND t.user_id=h.user_id AND t.workspace_id IS NULL
    AND t.sender_id IS NULL AND t.group_id IS NULL AND t.is_deleted IS NOT TRUE
   JOIN messages m ON m.id=a.app_context->>'sourceMessageId' AND m.topic_id=t.id AND m.user_id=h.user_id
    AND m.workspace_id IS NULL AND m.role='user' AND m.thread_id IS NULL AND m.group_id IS NULL
    AND m.is_deleted IS NOT TRUE AND m.updated_at=m.created_at AND m.created_at<=a.created_at
    AND m.created_at>=member.joined_at AND m.created_at>=e.authorized_at - interval '30 minutes'
   WHERE ${sameDay} AND e.assistant_id IS NULL AND e.work_category IS NULL AND e.hold_id=${turn.holdId} AND e.org_id=${turn.orgId} AND e.org_member_id=${turn.orgMemberId}
    AND e.mode='enforce' AND e.operation='chat' AND e.team_id IS NOT NULL AND e.reporting_date IS NOT NULL
    AND e.authorized_at>=a.created_at AND e.authorized_at>clock_timestamp()-interval '30 minutes'
   ON CONFLICT (operation_id) DO NOTHING
 `);
}
