// @vitest-environment node
import { DEFAULT_PROVIDER, DEFAULT_SUB_AGENT_MODEL } from '@lobechat/business-const';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { LobeChatDatabase } from '@/database/type';

import { actionCatalog, managedChat, parseReply } from './managerChat';
import type { ReportAccess } from './orgReportingService';

const { init, ledger, paused } = vi.hoisted(() => ({
  init: vi.fn(),
  ledger: vi.fn(),
  paused: vi.fn(),
}));
vi.mock('@/server/modules/ModelRuntime', () => ({ initModelRuntimeFromDB: init }));
vi.mock('@/server/services/aico/ledger/state', () => ({
  isLedgerAuthoritative: ledger,
  isLedgerPaused: paused,
}));

it('routes free-form questions to managed DeepSeek on the authenticated organization budget and drains settlement', async () => {
  const db = {} as LobeChatDatabase;
  const question = 'یک برنامه برای شروع کار بنویس';
  ledger.mockResolvedValue(true);
  const chat = vi.fn(
    (_payload, options) =>
      new Response(
        new ReadableStream({
          pull(controller) {
            options.callback.onFinal({ text: 'Answer' });
            controller.close();
          },
        }),
      ),
  );
  init.mockResolvedValue({ chat });
  await expect(managedChat(db, 'actor', 'org', { question }, {}, {})).resolves.toBe('Answer');
  expect(init).toHaveBeenCalledWith(db, 'actor', DEFAULT_PROVIDER, undefined, {
    billingContext: { source: 'organization', organizationId: 'org' },
    modelId: DEFAULT_SUB_AGENT_MODEL,
  });
  expect(chat.mock.calls[0][0].model).toMatch(/^deepseek-/);
  expect(chat.mock.calls[0][0].messages.at(-1).content).toContain(question);
  paused.mockResolvedValueOnce(true);
  await expect(managedChat(db, 'actor', 'org', { question }, {}, {})).rejects.toThrow(
    'LEDGER_REQUIRED',
  );
  ledger.mockResolvedValue(false);
  await expect(managedChat(db, 'actor', 'org', { question }, {}, {})).rejects.toThrow(
    'LEDGER_REQUIRED',
  );
  expect(init).toHaveBeenCalledTimes(1);
});

it('binds proposals to the current tenant, filters actions by role and rejects invalid model arguments', () => {
  const proc = { _def: { inputs: [z.object({ orgId: z.string(), teamId: z.string() })] } };
  const catalog = actionCatalog({ orgId: 'current', actor: { manager: false } } as ReportAccess, {
    inviteMember: proc,
    deleteOrganization: proc,
  });
  const reply = (name: string, input: unknown) =>
    parseReply(JSON.stringify({ reply: 'Review', action: { name, input } }), catalog);
  expect(reply('inviteMember', { orgId: 'foreign', teamId: 'one' }).action?.input).toEqual({
    orgId: 'current',
    teamId: 'one',
  });
  expect(() => reply('deleteOrganization', {})).toThrow();
  expect(() => reply('inviteMember', {})).toThrow();
  expect(() => reply('constructor', {})).toThrow();
  expect(parseReply('hello', catalog)).toEqual({ reply: 'hello', action: null });
});

it.each([
  [new Response(null, { status: 503 }), 'MANAGER_UNAVAILABLE'],
  [new Response(null, { status: 403 }), 'MANAGER_REQUEST_FAILED'],
  [new Response(), 'MANAGER_UNAVAILABLE'],
  [{ errorType: 'InsufficientQuota', error: { status: 429 } }, 'MANAGER_REQUEST_FAILED'],
  [{ errorType: 'ProviderBizError', error: { status: 502 } }, 'MANAGER_UNAVAILABLE'],
  [{ status: 401, code: 'server_error' }, 'MANAGER_REQUEST_FAILED'],
  [new DOMException('timeout', 'TimeoutError'), 'MANAGER_UNAVAILABLE'],
])('classifies managed provider response %# before retrying', async (response, result) => {
  ledger.mockResolvedValue(true);
  init.mockResolvedValue({
    chat: async () => {
      if (response instanceof Response) return response;
      throw response;
    },
  });
  await expect(
    managedChat({} as LobeChatDatabase, 'actor', 'org', { question: 'Hello' }, {}, {}),
  ).rejects.toThrow(result);
});

it('resolves MiniMax with the same authenticated organization and enforces its own model policy', async () => {
  const db = {} as LobeChatDatabase;
  ledger.mockResolvedValue(true);
  init.mockRejectedValueOnce(new Error('MODEL_NOT_ALLOWED'));
  await expect(
    managedChat(db, 'actor', 'org', { question: 'Hello' }, {}, {}, 'minimax-m3.1-flash'),
  ).rejects.toThrow('MODEL_NOT_ALLOWED');
  expect(init).toHaveBeenLastCalledWith(db, 'actor', DEFAULT_PROVIDER, undefined, {
    billingContext: { source: 'organization', organizationId: 'org' },
    modelId: 'minimax-m3.1-flash',
  });
});

it('preserves a terminal settlement failure even when the timeout has elapsed', async () => {
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(AbortSignal.abort(new DOMException('timeout', 'TimeoutError')));
  try {
    ledger.mockResolvedValue(true);
    init.mockResolvedValue({
      chat: async () => {
        throw new Error('SETTLEMENT_FAILED');
      },
    });
    await expect(
      managedChat({} as LobeChatDatabase, 'actor', 'org', { question: 'Hello' }, {}, {}),
    ).rejects.toThrow('MANAGER_REQUEST_FAILED');
  } finally {
    timeout.mockRestore();
  }
});
