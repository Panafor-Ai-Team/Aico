import { createHash } from 'node:crypto';

import { z } from 'zod';

import { classifierInstruction } from './usageClassifierService';

// Deployment approval binds a regional, fixed-model chat-completions endpoint.
// Provider-side controls must enforce the attested region, maximum per-call
// charge (including input and overhead), and zero retention and training.
// No user input, provider settings or forwarded headers configure this client.
const id = z.string().regex(/^[\w./:-]{1,160}$/);
const deployment = z
  .object({
    approvalId: id,
    credentialRef: id,
    provider: id,
    model: id,
    region: id,
    origin: z
      .string()
      .max(256)
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            url.origin === value &&
            url.protocol === 'https:' &&
            !url.port &&
            /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(url.hostname) &&
            !/\.(?:local|localhost|internal)$/.test(url.hostname)
          );
        } catch {
          return false;
        }
      }),
    funding: z.literal('platform'),
    retention: z.literal(false),
    training: z.literal(false),
    maxMicroUsd: z.number().int().safe().positive(),
  })
  .strict();

export const classifier = deployment.extend({
  funding: z.enum(['platform', 'member']),

  version: z.literal(1),
  threshold: z.number().positive().max(1),
  calibrationId: z.string().regex(/^[a-f0-9]{64}$/),
  attemptLimit: z.number().int().min(1).max(3),
});
export const manager = deployment.extend({
  version: z.literal(1),
  maxTokens: z.number().int().safe().min(512),
});

export type Deployment = z.infer<typeof deployment>;
export function readManifest(raw?: string): unknown {
  if (!raw || raw.length > 4096) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export const guidance =
  'Select guidance for the named dashboard view. Use period for time comparisons, coverage for attribution limits, review for recommended actions. Return JSON with only the key narrative and one of these values.';

export const classifierTokenLimit = 10240;
export const maxOutput = 128;

// Pin the entire strict, flat manifest, independent of JSON key order. The
// deployment approver provisions this separately from editable routing data.
// Never compute the trusted pin from live environment variables at startup.
export function deploymentPin(feature: 'classifier' | 'manager', raw: unknown) {
  const manifest = (feature === 'classifier' ? classifier : manager).parse(raw);
  const ordered = Object.fromEntries(
    Object.keys(manifest)
      .sort()
      .map((key) => [key, Reflect.get(manifest, key)]),
  );
  return createHash('sha256')
    .update(
      JSON.stringify([
        feature === 'classifier' ? 'nightly-v1-6h' : 'org-ai-deployment-v1',
        feature,
        ordered,
        maxOutput,
        feature === 'classifier' ? classifierTokenLimit : null,
        feature === 'classifier' ? classifierInstruction : guidance,
      ]),
    )
    .digest('hex');
}
