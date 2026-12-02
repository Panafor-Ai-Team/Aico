import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActionDraft, ActionProvider } from '~common/panabot/integrations';

import { IntegrationActions, validateDraft } from './actions';
import { ActionLedger } from './ledger';

const fixtures = [
  {
    provider: 'github',
    credential: 'fixture',
    target: '123',
    answer: { number: 42 },
    list: [
      { full_name: 'owner/private', has_issues: true, id: 123, permissions: { push: true } },
      { full_name: 'owner/unwritable', has_issues: true, id: 124, permissions: { pull: true } },
    ],
    url: 'https://api.github.com/repos/owner/private/issues',
    payload: { title: 'Issue', body: 'Draft text' },
  },
  {
    provider: 'slack',
    credential: 'fixture',
    target: 'C1234567',
    answer: { channel: 'C1234567', ok: true, ts: '123.5' },
    list: {
      ok: true,
      channels: [
        { name: 'general', id: 'C1234567', is_member: true },
        { name: 'other', id: 'C1234123', is_member: false },
      ],
    },
    url: 'https://slack.com/api/chat.postMessage',
    payload: { channel: 'C1234567', text: 'Draft text', mrkdwn: false },
  },
  {
    provider: 'telegram',
    credential: '123456:fixture',
    target: '-123',
    answer: { ok: true, result: { chat: { id: -123 }, message_id: 32 } },
    list: {
      ok: true,
      result: [
        { message: { chat: { id: -123, title: 'Family', type: 'group' }, text: 'not returned' } },
        { message: { chat: { id: -123, title: 'Family', type: 'group' } } },
      ],
    },
    url: 'https://api.telegram.org/bot123456:fixture/sendMessage',
    payload: { chat_id: '-123', text: 'Draft text' },
  },
] as const;

function draft(provider: ActionProvider, targetId: string): ActionDraft {
  return {
    body: 'Draft text',
    id: randomUUID(),
    provider,
    targetId,
    title: provider === 'github' ? 'Issue' : '',
  };
}

describe('human-authored integration operations', () => {
  it.each(fixtures)(
    'requires a previously enumerated $provider target for that credential and posts fixed fields',
    async (f) => {
      const fetcher = vi.fn<typeof fetch>();
      const svc = new IntegrationActions(fetcher);
      const job = draft(f.provider, f.target);
      const signal = new AbortController().signal;
      await expect(svc.send('account', job, f.credential, signal)).rejects.toThrow(
        'PANABOT_TARGET_EXPIRED',
      );
      expect(fetcher).not.toHaveBeenCalled();
      fetcher.mockResolvedValueOnce(Response.json(f.list));
      const recipients = await svc.enumerate('account', f.provider, f.credential);
      expect(recipients).toHaveLength(1);
      expect(recipients[0].id).toBe(f.target);
      if (f.provider === 'telegram') {
        expect(String(fetcher.mock.calls[0][0])).toContain('getUpdates?timeout=0&limit=50');
        expect(String(fetcher.mock.calls[0][0])).not.toContain('offset');
        expect(JSON.stringify(recipients)).not.toContain('not returned');
      }
      await expect(svc.send('rotated account', job, f.credential, signal)).rejects.toThrow(
        'PANABOT_TARGET_EXPIRED',
      );
      fetcher.mockResolvedValueOnce(Response.json(f.answer));
      await svc.send('account', job, f.credential, signal);
      const [url, init] = fetcher.mock.calls[1];
      expect(String(url)).toBe(f.url);
      expect(init).toMatchObject({ credentials: 'omit', method: 'POST', redirect: 'error' });
      expect(JSON.parse(String(init?.body))).toMatchObject(f.payload);
      expect(JSON.stringify(recipients)).not.toContain(f.credential);
    },
  );

  it('requires a selected Discord guild then restricts sending to enumerated message channels', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const svc = new IntegrationActions(fetcher);
    await expect(svc.enumerate('b', 'discord', 'fixture', '123456')).rejects.toThrow(
      'PANABOT_TARGET_EXPIRED',
    );
    fetcher.mockResolvedValueOnce(Response.json([{ id: '123456', name: 'Work' }]));
    expect(await svc.enumerate('b', 'discord', 'fixture')).toEqual([
      { id: '123456', collection: true, label: 'Work' },
    ]);
    fetcher.mockResolvedValueOnce(
      Response.json([
        { id: '654321', name: 'notes', type: 0 },
        { id: '555555', name: 'voice', type: 2 },
      ]),
    );
    expect(await svc.enumerate('b', 'discord', 'fixture', '123456')).toEqual([
      { id: '654321', collection: false, label: 'Work / notes' },
    ]);
    await expect(
      svc.send('b', draft('discord', '123456'), 'fixture', new AbortController().signal),
    ).rejects.toThrow('PANABOT_TARGET_EXPIRED');
    fetcher.mockResolvedValueOnce(Response.json({ id: '999999', channel_id: '654321' }));
    await svc.send('b', draft('discord', '654321'), 'fixture', new AbortController().signal);
    expect(String(fetcher.mock.calls[2][0])).toBe(
      'https://discord.com/api/v10/channels/654321/messages',
    );
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toMatchObject({
      allowed_mentions: { parse: [] },
      content: 'Draft text',
      enforce_nonce: true,
    });
  });

  it('rejects empty, excessive or malformed drafts and ignores expired selections', async () => {
    const job = draft('github', '123');
    validateDraft(job);
    for (const change of [
      { id: 'not-uuid' },
      { body: '' },
      { body: 'a'.repeat(4001) },
      { title: 'one\ntwo' },
    ])
      expect(() => validateDraft({ ...job, ...change })).toThrow('PANABOT_ACTION_INVALID');
    expect(() => validateDraft({ ...draft('discord', '123456'), body: 'x'.repeat(2001) })).toThrow(
      'PANABOT_ACTION_INVALID',
    );
    const svc = new IntegrationActions(
      vi.fn<typeof fetch>().mockResolvedValue(Response.json(fixtures[0].list)),
    );
    await svc.enumerate('session', 'github', 'fixture');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 610_000);
    try {
      expect(() => svc.getTarget('session', '123')).toThrow('PANABOT_TARGET_EXPIRED');
    } finally {
      now.mockRestore();
    }
  });
});

describe('durable scope-local integration action receipts', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'panabot-actions-'));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));
  it('deduplicates repeated submissions, detects conflicting reuse and keeps bodies out of the database', () => {
    const ledger = new ActionLedger(folder, 'process-1');
    const job = draft('github', '42');
    expect(ledger.claim(job, 'Docs')).toBe(true);
    expect(ledger.claim(job, 'Docs')).toBe(false);
    expect(ledger.existing(job)).toMatchObject({ status: 'sending' });
    expect(() => ledger.existing({ ...job, body: 'different' })).toThrow('PANABOT_ACTION_CONFLICT');
    expect(ledger.finish(job.id, 'succeeded')).toMatchObject({ status: 'succeeded' });
    expect(new ActionLedger(folder, 'process-2').existing(job)).toMatchObject({
      status: 'succeeded',
    });
    expect(
      readFileSync(path.join(folder, 'integration-actions.sqlite')).includes(Buffer.from(job.body)),
    ).toBe(false);
  });
  it('retains ambiguity across restarts and cancels both sides of the dispatch boundary', () => {
    const ledger = new ActionLedger(folder, 'first');
    const job = draft('slack', 'C123456');
    ledger.claim(job, 'general');
    const reopen = new ActionLedger(folder, 'next');
    expect(reopen.recent()[0]).toMatchObject({
      reason: 'PANABOT_ACTION_UNCERTAIN',
      status: 'needs_review',
    });
    expect(reopen.claim(job, 'general')).toBe(false);
    const before = draft('slack', 'C123456');
    reopen.cancel(before.id);
    expect(() => reopen.claim(before, 'general')).toThrow('PANABOT_ACTION_CANCELLED');
    const after = draft('slack', 'C123456');
    reopen.claim(after, 'general');
    reopen.cancel(after.id);
    expect(reopen.finish(after.id, 'succeeded')).toMatchObject({ status: 'needs_review' });
    expect(new ActionLedger(path.join(folder, 'other'), 'next').recent()).toEqual([]);
  });
});
