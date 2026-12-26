import type { ManagerTool } from '@/services/orgReporting';

export function managerRequest(chatEnabled: boolean, draft: string, tool?: ManagerTool) {
  if (tool) return { kind: 'report', tool } as const;
  const question = draft.trim();
  return chatEnabled && question ? ({ kind: 'chat', question } as const) : null;
}
