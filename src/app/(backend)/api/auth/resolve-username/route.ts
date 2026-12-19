import { eq } from 'drizzle-orm';
import { type NextRequest, NextResponse } from 'next/server';

import { users } from '@/database/schemas/user';
import { serverDB } from '@/database/server';
import { recordAuthAbuseSignal } from '@/server/services/aico/securityAlert';

import { clientKeyFromRequest, consumeCheckUserRateLimit } from '../check-user/rateLimit';
import { createSignInTicket } from '../signinTicket';

export interface ResolveUsernameResponseData {
  exists: boolean;
  /**
   * Opaque short-lived ticket for the password step. The account email is
   * never returned to unauthenticated callers (QA A01) — knowing a public
   * username must not disclose the owner's private email address.
   */
  ticket?: string;
}

/**
 * Resolve a username for sign-in without disclosing the account email.
 * Returns a signed ticket the password step redeems server-side.
 * Rate-limited like check-user (AUTH-001).
 */
export async function POST(req: NextRequest) {
  try {
    const clientKey = clientKeyFromRequest(req);
    if (!consumeCheckUserRateLimit(clientKey)) {
      void recordAuthAbuseSignal(serverDB, {
        key: clientKey,
        kind: 'rate_limit',
        threshold: 5,
        windowMs: 5 * 60_000,
      });
      return NextResponse.json(
        { error: 'Too many requests', exists: false },
        { status: 429, headers: { 'Retry-After': '60' } },
      );
    }

    const body = await req.json();
    const { username } = body;

    if (!username || typeof username !== 'string' || !username.trim()) {
      return NextResponse.json({ error: 'Username is required', exists: false }, { status: 400 });
    }

    const [user] = await serverDB
      .select({ email: users.email })
      .from(users)
      .where(eq(users.username, username.trim()))
      .limit(1);

    if (!user?.email) {
      return NextResponse.json({ exists: false } satisfies ResolveUsernameResponseData);
    }

    const ticket = createSignInTicket(user.email);
    if (!ticket) {
      return NextResponse.json({ error: 'Internal server error', exists: false }, { status: 500 });
    }

    return NextResponse.json({
      exists: true,
      ticket,
    } satisfies ResolveUsernameResponseData);
  } catch (error) {
    console.error('Error resolving username:', error);
    return NextResponse.json({ error: 'Internal server error', exists: false }, { status: 500 });
  }
}
