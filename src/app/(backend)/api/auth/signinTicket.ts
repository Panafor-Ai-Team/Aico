import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { authEnv } from '@/envs/auth';

/**
 * Short-lived encrypted ticket that lets a username sign-in complete without
 * the server ever handing the account's email address to an unauthenticated
 * caller (QA A01). The payload (email + expiry) is AES-256-GCM encrypted
 * under a key derived from AUTH_SECRET: a ticket holder cannot read the
 * email out of it, and any tampering fails GCM authentication. Clients treat
 * the ticket as opaque; only the server-side signin-ticket route opens it.
 */
const TICKET_TTL_MS = 5 * 60_000;

const ticketKey = (): Buffer | null => {
  if (!authEnv.AUTH_SECRET) return null;
  return createHash('sha256').update(authEnv.AUTH_SECRET).digest();
};

const b64url = (buf: Buffer): string => buf.toString('base64url');

export const createSignInTicket = (email: string): string | null => {
  const key = ticketKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify({ email, exp: Date.now() + TICKET_TTL_MS }), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map(b64url).join('.');
};

export const verifySignInTicket = (ticket: string): string | null => {
  const key = ticketKey();
  if (!key) return null;
  try {
    const parts = ticket.split('.');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, ctB64] = parts;
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ctB64, 'base64url')),
      decipher.final(),
    ]);
    const data = JSON.parse(plaintext.toString('utf8')) as { email?: unknown; exp?: unknown };
    if (typeof data.email !== 'string' || typeof data.exp !== 'number') return null;
    if (data.exp < Date.now()) return null;
    return data.email;
  } catch {
    return null;
  }
};
