import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function signingKey(secret: string) {
  if (!secret) throw new Error('QQ client secret is required');
  const seed = Buffer.alloc(32).fill(Buffer.from(secret));
  return createPrivateKey({
    format: 'der',
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    type: 'pkcs8',
  });
}

export function signWebhookResponse(timestamp: string, text: string, secret: string): string {
  return sign(null, Buffer.from(timestamp + text), signingKey(secret)).toString('hex');
}

export function verifyWebhook(body: string, headers: Headers, secret: string): boolean {
  const timestamp = headers.get('x-signature-timestamp');
  const signature = headers.get('x-signature-ed25519');
  if (
    !secret ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    !signature ||
    !/^[\da-f]{128}$/i.test(signature)
  )
    return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  return verify(
    null,
    Buffer.from(timestamp + body),
    createPublicKey(signingKey(secret)),
    Buffer.from(signature, 'hex'),
  );
}
