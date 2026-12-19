import { beforeEach, describe, expect, it, vi } from 'vitest';

import { consumeCheckUserRateLimit } from '../check-user/rateLimit';
import { verifySignInTicket } from '../signinTicket';
import { POST } from './route';

const { mockLimit, mockSelect } = vi.hoisted(() => {
  const mockLimit = vi.fn();
  const mockWhere = vi.fn(() => ({ limit: mockLimit }));
  const mockFrom = vi.fn(() => ({ where: mockWhere }));
  const mockSelect = vi.fn(() => ({ from: mockFrom }));
  return { mockLimit, mockSelect };
});

vi.mock('@/database/server', () => ({
  serverDB: { select: mockSelect },
}));

vi.mock('@/database/schemas/user', () => ({
  users: { email: 'email', username: 'username' },
}));

vi.mock('@/envs/auth', () => ({
  authEnv: { AUTH_SECRET: 'resolve-username-test-secret' },
}));

vi.mock('../check-user/rateLimit', () => ({
  clientKeyFromRequest: vi.fn(() => '203.0.113.10'),
  consumeCheckUserRateLimit: vi.fn(() => true),
}));

vi.mock('@/server/services/aico/securityAlert', () => ({
  recordAuthAbuseSignal: vi.fn(),
}));

describe('POST /api/auth/resolve-username (QA A01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(consumeCheckUserRateLimit).mockReturnValue(true);
  });

  const post = (body: unknown) =>
    POST(
      new Request('https://example.com/api/auth/resolve-username', {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }) as never,
    );

  it('returns a ticket and never the email when the username exists', async () => {
    mockLimit.mockResolvedValueOnce([{ email: 'owner@example.com' }]);

    const res = await post({ username: 'someuser' });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.exists).toBe(true);
    expect(json).not.toHaveProperty('email');
    expect(typeof json.ticket).toBe('string');
    // The ticket is encrypted: the email must not be recoverable from it by eye.
    expect(json.ticket).not.toContain('owner@example.com');
    expect(json.ticket).not.toContain(Buffer.from('owner@example.com').toString('base64url'));
    // The ticket redeems server-side to the account email only.
    expect(verifySignInTicket(json.ticket)).toBe('owner@example.com');
    // Tampering with the ciphertext segment fails authentication.
    const parts = (json.ticket as string).split('.');
    const tampered = [...parts];
    tampered[2] = Buffer.from('tampered-ciphertext').toString('base64url');
    expect(verifySignInTicket(tampered.join('.'))).toBeNull();
  });

  it('returns exists:false without a ticket when the username is missing', async () => {
    mockLimit.mockResolvedValueOnce([]);

    const res = await post({ username: 'ghost' });
    const json = await res.json();

    expect(json).toEqual({ exists: false });
  });

  it('returns 429 when rate limited and never queries', async () => {
    vi.mocked(consumeCheckUserRateLimit).mockReturnValueOnce(false);

    const res = await post({ username: 'someuser' });
    const json = await res.json();

    expect(res.status).toBe(429);
    expect(json.exists).toBe(false);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('rejects a missing username with 400', async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    expect(mockSelect).not.toHaveBeenCalled();
  });
});
