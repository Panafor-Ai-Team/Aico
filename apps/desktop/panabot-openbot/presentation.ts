import type { ForeignProviderId } from '@openbot/contracts/agent-providers';
import type { AgentTask, DraftAttachment } from '@openbot/contracts/ipc';
import type { AgentMessage, AgentProfile } from '@openbot/ui/data';
import {
  MAIN_THREAD_ID,
  type ThreadItem,
} from '@openbot/ui/features/conversation/threads/thread-types';

import type {
  PanabotAttachment,
  PanabotBot,
  PanabotRun,
  PanabotThread,
} from '../src/common/panabot/contracts';
import { readAssistantText } from '../src/common/panabot/responseText';
import type { EmbeddedWorkspace } from './contract';

export function runReasonLabel(state: EmbeddedWorkspace, run: PanabotRun) {
  const labels = run.walletOrganizationId ? state.organizationReasonLabels : state.reasonLabels;
  return labels[run.reason ?? ''];
}

export function visibleRunErrorDetail(
  state: EmbeddedWorkspace,
  run: PanabotRun,
): string | undefined {
  const mapped = Boolean(runReasonLabel(state, run));
  const detail = run.errorDetail?.trim();
  const isRedundantCode =
    mapped &&
    (!detail ||
      detail === run.reason ||
      detail === `Error: ${run.reason}` ||
      /^(?:Error:\s*)?PANABOT_[A-Z_]+$/u.test(detail) ||
      (run.reason === 'PANABOT_COMPUTER_STOPPED' && /^(?:AbortError|Error):/iu.test(detail)));
  const parts = [
    !mapped ? run.reason?.trim() : undefined,
    !isRedundantCode ? detail : undefined,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

export const isRunning = (run: PanabotRun) => ['queued', 'running'].includes(run.status);

export function agentProfile(bot: PanabotBot): AgentProfile & Pick<PanabotBot, 'portrait'> {
  return {
    avatarHue: null,
    avatarSeed: bot.id,
    avatarUrl: null,
    description: '',
    id: bot.id,
    model: bot.model,
    name: bot.name,
    notifications: false,
    portrait: bot.portrait,
    preview: '',
    provider: 'pana-managed' as ForeignProviderId,
    reasoningEffort: 'none',
    threadId: null,
    time: '',
    title: '',
  };
}

export function threadItem(thread: PanabotThread, runs: readonly PanabotRun[]): ThreadItem {
  const latest = runs.find(({ threadId }) => threadId === thread.id);
  return {
    id: thread.id,
    kind: 'side',
    status:
      latest?.status === 'running'
        ? { kind: 'working' }
        : latest?.status === 'queued'
          ? { kind: 'queued' }
          : latest?.status === 'waiting_user'
            ? { kind: 'waiting', reason: 'question' }
            : latest?.status === 'failed'
              ? { kind: 'failed' }
              : { kind: 'idle' },
    title: thread.name,
    updatedAt: new Date(latest?.updatedAt ?? thread.createdAt).toISOString(),
  };
}

export function runTask(run: PanabotRun, reason?: string): AgentTask {
  const running = isRunning(run);
  return {
    activeTurnId: running ? run.id : null,
    agentId: run.botId,
    closedAt: null,
    createdAt: new Date(run.createdAt).toISOString(),
    error: reason ?? null,
    hold: null,
    id: run.id,
    origin: 'user',
    outcome: run.status === 'succeeded' ? 'completed' : run.status === 'failed' ? 'failed' : null,
    progress: null,
    queuedMessages: [],
    state: running ? (run.status === 'queued' ? 'queued' : 'running') : 'idle',
    threadId: run.threadId ?? MAIN_THREAD_ID,
    title: run.prompt,
    updatedAt: new Date(run.updatedAt).toISOString(),
  };
}

export function attachment(file: PanabotAttachment): DraftAttachment {
  return {
    id: file.id,
    kind: 'file',
    mimeType: 'text/plain',
    name: file.name,
    previewKind: 'text',
    previewUrl: null,
    size: file.size,
  };
}

export function sendPrompt(text: string, files: PanabotAttachment[], fallback: string) {
  return text.trim() || (files.length ? fallback : '');
}

export function activityStatus(run: PanabotRun | undefined, sending: boolean, delayed: boolean) {
  if (run?.status === 'running') return delayed ? 'noProgress' : 'processing';
  if (run?.status === 'queued') return 'queuedMessage';
  if (sending) return delayed ? 'sendDelayed' : 'sendingMessage';
}

export function currentRun(runs: PanabotRun[]) {
  return runs.find((run) => run.status === 'running') ?? runs.find(isRunning) ?? runs.at(-1);
}

export function runMessages(
  run: PanabotRun,
  partial: string | undefined,
  files?: ReadonlyMap<string, PanabotAttachment>,
): AgentMessage[] {
  const createdAt = new Date(run.createdAt).toISOString();
  const prompt: AgentMessage = {
    author: 'you',
    body: run.prompt,
    createdAt,
    id: run.id + '-prompt',
    kind: 'text',
    time: '',
    turnId: run.id,
  };
  if (files && run.attachmentIds?.length) {
    prompt.attachments = run.attachmentIds.flatMap((id) => {
      const file = files.get(id);
      return file ? [attachment(file)] : [];
    });
  }
  const text = run.result
    ? readAssistantText(run.result).text
    : run.status === 'running'
      ? partial
      : undefined;
  return text
    ? [
        prompt,
        {
          author: 'agent',
          body: text,
          createdAt: new Date(run.updatedAt).toISOString(),
          id: run.id + '-answer',
          kind: 'text',
          senderAgentId: run.botId,
          streaming: !run.result,
          time: '',
          turnId: run.id,
        },
      ]
    : [prompt];
}
