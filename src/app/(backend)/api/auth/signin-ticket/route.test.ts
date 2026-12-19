import { beforeEach, describe, expect, it, vi } from 'vitest';

import { consumeCheckUserRateLimit } from '../check-user/rateLimit';
import { createSignInTicket } from '../signinTicket';
import { POST } from './route';

const { mockSignInEmail } = vi.hoisted(() => ({
  mockSignInEmail: vi.fn(),
}));

vi.mock('@/auth', () => ({
  auth: { api: { signInEmail: mockSignInEmail } },
}));

vi.mock('@/envs/auth', () => ({
  authEnv: { AUTH_SECRET: 'signin-ticket-test-secret' },
}));

vi.mock('../check-user/rateLimit', () => ({
  clientKeyFromRequest: vi.fn(() => '203.0.113.10'),
  consumeCheckUserRateLimit: vi.fn(() => true),
}));

describe('POST /api/auth/signin-ticket (QA A01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(consumeCheckUserRateLimit).mockReturnValue(true);
  });

  const post = (body: unknown) =>
    POST(
      new Request('https://example.com/api/auth/signin-ticket', {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }) as never,
    );

  it('redeems a valid ticket against Better Auth with the server-side email', async () => {
    const ticket = createSignInTicket('owner@example.com')!;
    mockSignInEmail.mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));

    const res = await post({ password: 'password123', ticket });

    expect(res.status).toBe(200);
    expect(mockSignInEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        asResponse: true,
        body: { email: 'owner@example.com', password: 'password123' },
      }),
    );
  });

  it('rejects a tampered ticket without calling Better Auth', async () => {
    const ticket = createSignInTicket('owner@example.com')!;
    const tampered = ticket.slice(0, -2) + 'xx';

    const res = await post({ password: 'password123', ticket: tampered });
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(json.code).toBe('INVALID_TICKET');
    expect(mockSignInEmail).not.toHaveBeenCalled();
  });

  it('rejects a missing password with 400', async () => {
    const ticket = createSignInTicket('owner@example.com')!;

    const res = await post({ ticket });

    expect(res.status).toBe(400);
    expect(mockSignInEmail).not.toHaveBeenCalled();
  });
});
