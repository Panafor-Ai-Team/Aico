import { AsyncTaskStatus, AsyncTaskType } from '@lobechat/types';
import { sql } from 'drizzle-orm';

import type { LobeChatDatabase } from '@/database/type';

// The async task is created on the server before dispatch. Completion may
// arrive via webhook, polling, timeout, or after a worker restart. Only the
// winning terminal task is evidence. Never revise its original payer or cost.
export async function reconcileVideoOutcomes(db: LobeChatDatabase) {
  await db.execute(sql`
   WITH terminal AS (
     SELECT e.operation_id,t.updated_at,t.status
     FROM org_usage_events e
     JOIN async_tasks t ON e.operation_id='video:'||t.id::text
     JOIN organization_members m ON m.org_id=e.org_id AND m.id=e.org_member_id AND m.user_id=t.user_id
     WHERE e.operation='video' AND e.mode IN ('off','shadow')
       AND (e.outcome IS NULL OR e.outcome IN ('submitted','not_metered'))
       AND t.type=${AsyncTaskType.VideoGeneration}
       AND t.status IN (${AsyncTaskStatus.Success},${AsyncTaskStatus.Error})
     ORDER BY t.updated_at,t.id LIMIT 500 FOR UPDATE OF e SKIP LOCKED
   )
   UPDATE org_usage_events e SET completed_at=t.updated_at,
     outcome=CASE WHEN t.status=${AsyncTaskStatus.Success} THEN 'completed' ELSE 'failed' END
   FROM terminal t WHERE e.operation_id=t.operation_id
 `);
}
