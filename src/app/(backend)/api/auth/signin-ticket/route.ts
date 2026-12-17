import { type NextRequest, NextResponse } from 'next/server';

import { auth } from '@/auth';

import { clientKeyFromRequest, consumeCheckUserRateLimit } from '../check-user/rateLimit';
import { verifySignInTicket } from '../signinTicket';

/**
 * Redeem a username sign-in ticket (see ../signinTicket) against Better Auth
 * without the client ever learning the account email. The auth response
 * (including its Set-Cookie session headers) is forwarded as-is.
 */
export async function POST(req: NextRequest) {
  try {
    const clientKey = clientKeyFromRequest(req);
    if (!consumeCheckUserRateLimit(clientKey)) {
      return NextResponse.json(
        { code: 'TOO_MANY_REQUESTS', message: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': '60' } },
      );
    }

    const body = await req.json().catch(() => null);
    const ticket = typeof body?.ticket === 'string' ? body.ticket : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!ticket || !password) {
      return NextResponse.json(
        { code: 'BAD_REQUEST', message: 'ticket and password are required' },
        { status: 400 },
      );
    }

    const email = verifySignInTicket(ticket);
    if (!email) {
      return NextResponse.json(
        { code: 'INVALID_TICKET', message: 'Sign-in session expired. Start again.' },
        { status: 401 },
      );
    }

    return auth.api.signInEmail({
      asResponse: true,
      body: { email, password },
      headers: req.headers,
    });
  } catch (error) {
    console.error('Error redeeming sign-in ticket:', error);
    return NextResponse.json(
      { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' },
      { status: 500 },
    );
  }
}
