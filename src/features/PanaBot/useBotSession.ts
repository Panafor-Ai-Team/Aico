import { useState } from 'react';

import type { PanabotAttachment } from './bridge';

interface Draft {
  files: PanabotAttachment[];
  groupId: string;
  prompt: string;
}

const emptyDraft: Draft = { files: [], groupId: '', prompt: '' };

export function useBotSession() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selectedId, setSelectedId] = useState<string>();
  const [archived, setArchived] = useState(false);
  const [threads, setThreads] = useState<Record<string, string | null>>({});
  const [targetRun, setTargetRun] = useState<string>();

  return {
    archived,
    draft: (id: string) => drafts[id] ?? emptyDraft,
    selectedId,
    setArchived,
    setSelectedId,
    setTargetRun,
    targetRun,
    threadFor: (botId: string) => threads[botId] ?? null,
    selectThread: (botId: string, threadId: string | null) =>
      setThreads((previous) => ({ ...previous, [botId]: threadId })),
    updateDraft: (id: string, change: (draft: Draft) => Draft) => {
      setDrafts((previous) => {
        const current = previous[id] ?? emptyDraft;
        const next = change(current);
        return next === current ? previous : { ...previous, [id]: next };
      });
    },
  };
}

export type PanaBotSession = ReturnType<typeof useBotSession>;
