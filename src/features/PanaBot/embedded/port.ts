import { z } from 'zod';

import {
  OPENBOT_ORIGIN,
  type WorkspaceAction,
  type WorkspaceMessage,
} from '../../../../apps/desktop/panabot-openbot/contract';
import { MAX_ATTACHMENT_BYTES } from '../../../../apps/desktop/src/common/panabot/attachmentLimits.json';
import type { PanabotParityAction } from '../../../../apps/desktop/src/common/panabot/contracts';
import type { PanabotCommand } from '../bridge';

const id = z.string().uuid();
const allowedCommands: ReadonlySet<unknown> = new Set([
  'saveBot',
  'archiveBot',
  'saveThread',
  'startRun',
  'cancelRun',
  'cancelWorkflow',
  'answerRun',
  'retryRun',
  'saveGroup',
  'saveSkill',
  'saveContact',
  'saveWorkflow',
  'startWorkflow',
  'saveRoutine',
] satisfies PanabotCommand['type'][]);
// Main validates the entire command with its strict SQLite command schema before execution.
// The isolated UI only gets these named commands and cannot supply a workspace identity.
const panabotCommandSchema = z.custom<PanabotCommand>((value) => {
  if (
    !value ||
    typeof value !== 'object' ||
    'scope' in value ||
    !('type' in value) ||
    !('commandId' in value)
  )
    return false;
  if (value.type === 'startRun' && 'walletOrganizationId' in value) return false;
  return allowedCommands.has(value.type) && id.safeParse(value.commandId).success;
});
const allowedParityActions: ReadonlySet<unknown> = new Set([
  'setPermission',
  'killAll',
  'diagnoseComputer',
  'hostRemote',
  'stopRemote',
  'connectRemote',
  'askSideQuestion',
  'deleteDashboardCard',
  'deleteHtmlVisual',
  'queryDataTable',
  'upsertMcpServer',
  'removeMcpServer',
  'listMcpTools',
  'importSkillDir',
  'exportAgentBundle',
  'importAgentBundle',
  'exportDiagnostics',
  'exportScheduleIcs',
  'addEmailAccount',
  'removeEmailAccount',
  'addEmailRule',
  'removeEmailRule',
  'previewSite',
  'publishSite',
  'deleteSite',
  'stopSitePreviews',
  'startLocalApi',
  'stopLocalApi',
  'closeEventWait',
  'upsertCrmRecord',
  'decideCrmProposal',
  'importNordPassCsv',
  'saveVaultSecret',
  'deleteVaultSecret',
  'deleteMemory',
  'saveMemory',
  'openSitePreview',
  'openWhatsApp',
  'runWorkflowGraph',
  'pollEmailRules',
  'setLiveVoice',
] satisfies PanabotParityAction['type'][]);

const panabotParityActionSchema = z.custom<PanabotParityAction>((value) => {
  if (!value || typeof value !== 'object' || 'scope' in value || !('type' in value)) return false;
  return allowedParityActions.has(value.type);
});

const kind = z.enum(['attachment', 'report']);
const panel = z.enum(['browser', 'device', 'groups', 'routines', 'skills', 'tools']);
const resume = z
  .object({
    agentId: id.optional(),
    drafts: z.record(
      z.string().max(73),
      z
        .object({
          files: z.array(
            z
              .object({
                createdAt: z.number(),
                id,
                name: z.string(),
                size: z.number().nonnegative(),
              })
              .strict(),
          ),
          text: z.string(),
        })
        .strict(),
    ),
    threads: z.record(id, id.or(z.literal('main'))),
  })
  .strict();
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('command'), command: panabotCommandSchema }).strict(),
  z.strictObject({
    dropped: z
      .strictObject({
        bytes: z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength <= MAX_ATTACHMENT_BYTES),
        name: z.string().min(1).max(255),
      })
      .optional(),
    type: z.literal('attach'),
  }),
  z.object({ type: z.literal('backToPanaChat') }).strict(),
  z.object({ type: z.literal('dictate') }).strict(),
  z.object({ type: z.literal('openArtifact'), id }).strict(),
  z.object({ type: z.literal('previewFile'), id, kind }).strict(),
  z.object({ type: z.literal('saveFileCopy'), id, kind }).strict(),
  z
    .object({
      type: z.literal('history'),
      botId: id,
      threadId: id.nullable(),
      before: id.optional(),
    })
    .strict(),
  z.object({ type: z.literal('openPanel'), panel, botId: id.optional() }).strict(),
  z
    .object({
      botId: id.optional(),
      freshMemories: z.boolean().optional(),
      includeMemories: z.boolean().optional(),
      type: z.literal('parityState'),
    })
    .strict(),
  z
    .object({
      action: panabotParityActionSchema,
      botId: id.optional(),
      type: z.literal('parityAction'),
    })
    .strict(),
  z.object({ type: z.literal('openConnections'), resume }).strict(),
  z.object({ type: z.literal('openMemory') }).strict(),
  z.object({ type: z.literal('openWallet') }).strict(),
  z.object({ type: z.literal('refreshWalletBalances') }).strict(),
  z.object({ text: z.string().trim().min(1).max(2000), type: z.literal('remember') }).strict(),
  z
    .object({
      enabled: z.boolean(),
      revision: z.number().int().positive(),
      routineId: id,
      type: z.literal('setRoutineComputer'),
    })
    .strict(),
  z
    .object({
      type: z.literal('usage'),
      range: z
        .object({
          agentId: id.optional(),
          endDate: z.iso.date(),
          startDate: z.iso.date(),
          timeZone: z.string().min(1).max(100),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('selectWallet'),
      organizationId: z.string().min(1).max(180).nullable(),
      resume,
    })
    .strict(),
  z.object({ type: z.literal('openExternal'), url: z.string().max(4096) }).strict(),
]);
const request = z
  .object({
    id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    type: z.literal('request'),
    action,
  })
  .strict();

type Options = {
  frame: () => Window | null;
  run: (action: WorkspaceAction) => Promise<unknown>;
  connected: () => void;
  rendered: () => void;
};

export function workspacePort(options: Options) {
  let port: MessagePort | null = null;
  let documentInstance: string | undefined;
  let closed = false;
  const send = (message: WorkspaceMessage) => port?.postMessage(message);
  const ready = (event: MessageEvent) => {
    const frame = options.frame();
    if (
      closed ||
      !frame ||
      event.source !== frame ||
      event.origin !== OPENBOT_ORIGIN ||
      event.data?.type !== 'panabot:ready'
    )
      return;
    const instance = typeof event.data.instance === 'string' ? event.data.instance : undefined;
    // Startup readiness and the host's activation ping may arrive together. Keep
    // the connected document's port; a reloaded document has a new instance.
    if (port && instance === documentInstance) return;
    documentInstance = instance;
    port?.close();
    const channel = new MessageChannel();
    const active = channel.port1;
    port = active;
    let last = 0;
    let pending = 0;
    let connected = false;
    let rendered = false;
    active.onmessage = async ({ data }) => {
      if (port !== active) return;
      if (data?.type === 'connected') {
        if (!connected) {
          connected = true;
          options.connected();
        }
        return;
      }
      if (data?.type === 'rendered') {
        if (connected && !rendered) {
          rendered = true;
          options.rendered();
        }
        return;
      }
      if (!Number.isSafeInteger(data?.id) || data.id <= 0) return;
      const parsed = request.safeParse(data);
      if (!parsed.success || data.id <= last || pending >= 16) {
        send({ id: data.id, type: 'response', error: 'PANABOT_REQUEST' });
        return;
      }
      last = data.id;
      const id = parsed.data.id;
      pending++;
      try {
        const result = await options.run(parsed.data.action);
        if (port === active) send({ id, type: 'response', result });
      } catch (error) {
        if (port === active)
          send({
            id,
            type: 'response',
            error:
              error instanceof Error
                ? (error.message.match(/\bPANABOT_[A-Z_]+\b/u)?.[0] ?? 'PANABOT_OPERATION')
                : 'PANABOT_OPERATION',
          });
      } finally {
        pending--;
      }
    };
    active.start();
    frame.postMessage({ type: 'panabot:connect' }, OPENBOT_ORIGIN, [channel.port2]);
  };
  window.addEventListener('message', ready);
  // Desktop tabs retain their iframe DOM while React Activity cleans up effects.
  // Ask the retained document to reconnect whenever its host becomes active again.
  options.frame()?.postMessage({ type: 'panabot:ping' }, OPENBOT_ORIGIN);
  return {
    send,
    close: () => {
      closed = true;
      window.removeEventListener('message', ready);
      port?.close();
      port = null;
    },
  };
}
