// @vitest-environment node
import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { endpointId, parseHook, signedHook } from './panabotHooks';

describe('panabotHooks signature verification and event parsing', () => {
  it('verifies GitHub HMAC-SHA256 signatures and parses issue & PR events', () => {
    const secret = 'github-webhook-secret-123456';
    const payload = {
      action: 'opened',
      issue: { body: 'Repro steps', id: 42, number: 99, title: 'Crash on startup' },
      repository: { full_name: 'Panafor-Ai-Team/Aico' },
    };
    const body = Buffer.from(JSON.stringify(payload));
    const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
    const headers = new Headers({ 'x-github-event': 'issues', 'x-hub-signature-256': sig });

    expect(signedHook('github', secret, headers, body)).toBe(true);
    expect(signedHook('github', 'wrong-secret-000000', headers, body)).toBe(false);

    const parsed = parseHook(
      { provider: 'github', source: 'Panafor-Ai-Team/Aico' },
      headers,
      payload,
    );
    expect(parsed).toMatchObject({ eventType: 'issues', id: 'issues:42', thread: '99' });
  });

  it('verifies Slack v0 signatures with timestamp replay protection and ignores self messages', () => {
    const secret = '0123456789abcdef0123456789abcdef';
    const now = 1_700_000_000_000;
    const ts = String(Math.floor(now / 1000));
    const payload = {
      event: {
        channel: 'C123456',
        text: 'Hello PanaBot',
        ts: '1700000000.000100',
        type: 'message',
        user: 'U999999',
      },
      event_id: 'Ev001',
      type: 'event_callback',
    };
    const body = Buffer.from(JSON.stringify(payload));
    const sig = 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:`).update(body).digest('hex');
    const headers = new Headers({
      'x-slack-request-timestamp': ts,
      'x-slack-signature': sig,
    });

    expect(signedHook('slack', secret, headers, body, now)).toBe(true);
    expect(signedHook('slack', secret, headers, body, now + 600_000)).toBe(false);

    const event = parseHook(
      { provider: 'slack', self: 'U111111', source: 'C123456' },
      headers,
      payload,
    );
    expect(event).toMatchObject({
      id: 'Ev001',
      prompt: 'Hello PanaBot',
      thread: '1700000000.000100',
    });

    const ignored = parseHook(
      { provider: 'slack', self: 'U999999', source: 'C123456' },
      headers,
      payload,
    );
    expect(ignored).toBeUndefined();
  });

  it('verifies Telegram secret tokens and produces deterministic endpoint IDs', () => {
    const secret = 'telegram-secret-token-abcdef';
    const headers = new Headers({ 'x-telegram-bot-api-secret-token': secret });
    expect(signedHook('telegram', secret, headers, Buffer.from('{}'))).toBe(true);

    const id1 = endpointId('u1', null, '11111111-1111-4111-8111-111111111111', 'telegram');
    const id2 = endpointId('u1', null, '11111111-1111-4111-8111-111111111111', 'telegram');
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^[a-f0-9]{64}$/);
  });
});
