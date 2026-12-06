import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

import { getAgentRuntimeRedisClient } from '@/server/modules/AgentRuntime/redis';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

export const hookProvider = z.enum(['discord', 'github', 'slack', 'telegram', 'webhook']);

export const hookConfig = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('github'),
    secret: z.string().min(16).max(256),
    source: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  }),
  z.object({
    provider: z.literal('slack'),
    secret: z.string().regex(/^[a-f\d]{32}$/i),
    self: z.string().regex(/^[UW][A-Z0-9]{5,31}$/),
    source: z.string().regex(/^[CGD][A-Z0-9]{5,31}$/),
  }),
  z.object({
    provider: z.literal('discord'),
    secret: z.string().min(16).max(256),
    source: z.string().regex(/^\d{6,24}$/),
  }),
  z.object({
    provider: z.literal('telegram'),
    secret: z.string().min(16).max(256),
    source: z.string().regex(/^-?\d{5,20}$/),
  }),
  z.object({
    provider: z.literal('webhook'),
    secret: z.string().min(16).max(256),
    source: z.string().min(1).max(120),
  }),
]);

type Config = z.infer<typeof hookConfig>;
type Stored = Omit<Config, 'secret'> & { cipher: string; self?: string };

const uuid = z.string().uuid();
const timestamp = z.string().regex(/^\d{10,12}\.\d{6}$/);

const slackEvent = z.object({
  event: z.object({
    bot_id: z.undefined().optional(),
    bot_profile: z.undefined().optional(),
    channel: z.string(),
    subtype: z.literal('thread_broadcast').optional(),
    text: z.string().min(1),
    thread_ts: timestamp.optional(),
    ts: timestamp,
    type: z.literal('message'),
    user: z.string().min(1),
  }),
  event_id: z.string().min(1).max(100),
  type: z.literal('event_callback'),
});

const githubIssueEvent = z.object({
  action: z.enum(['created', 'opened', 'reopened']),
  comment: z.object({ body: z.string(), id: z.number().int().positive() }).optional(),
  issue: z
    .object({
      body: z.string().nullish(),
      id: z.number().int().positive(),
      number: z.number().int().positive(),
      title: z.string(),
    })
    .optional(),
  pull_request: z
    .object({
      body: z.string().nullish(),
      id: z.number().int().positive(),
      number: z.number().int().positive(),
      title: z.string(),
    })
    .optional(),
  repository: z.object({ full_name: z.string() }),
});

const telegramUpdate = z.object({
  message: z.object({
    chat: z.object({ id: z.number().int() }),
    message_id: z.number().int(),
    text: z.string().min(1),
  }),
  update_id: z.number().int(),
});

function db() {
  const client = getAgentRuntimeRedisClient();
  if (!client) throw new Error('PanaBot events require Redis');
  return client;
}

export function endpointId(
  owner: string,
  organization: string | null,
  installation: string,
  provider: Config['provider'],
) {
  return createHash('sha256')
    .update(JSON.stringify([owner, organization, uuid.parse(installation), provider]))
    .digest('hex');
}

const root = (id: string) => 'panabot:hook:{' + id + '}';

export async function configureHook(id: string, value?: Config) {
  const key = root(id);
  if (!value) {
    await db().del(key, key + ':queue');
    return;
  }
  const gate = await KeyVaultsGateKeeper.initWithEnvKey();
  const stored: Stored = {
    cipher: await gate.encrypt(value.secret),
    provider: value.provider,
    source: value.source,
    ...(value.provider === 'slack' && { self: value.self }),
  };
  await db()
    .multi()
    .del(key + ':queue')
    .set(key, JSON.stringify(stored))
    .exec();
}

export function signedHook(
  provider: Config['provider'],
  secret: string,
  headers: Headers,
  body: Buffer,
  now = Date.now(),
): boolean {
  if (provider === 'telegram') {
    const actual = Buffer.from(headers.get('x-telegram-bot-api-secret-token') ?? '');
    const expected = Buffer.from(secret);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  const slack = provider === 'slack';
  const ts = headers.get('x-slack-request-timestamp') ?? '';
  if (slack && (!/^\d{10,12}$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300)) return false;
  const digest = createHmac('sha256', secret);
  if (slack) digest.update('v0:' + ts + ':');
  const expected = Buffer.from((slack ? 'v0=' : 'sha256=') + digest.update(body).digest('hex'));
  const headerName = slack
    ? 'x-slack-signature'
    : provider === 'github'
      ? 'x-hub-signature-256'
      : 'x-panabot-signature-256';
  const actual = Buffer.from(headers.get(headerName) ?? '');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function parseHook(
  config: Pick<Stored, 'provider' | 'self' | 'source'>,
  headers: Headers,
  payload: unknown,
) {
  if (config.provider === 'github') {
    const eventType = headers.get('x-github-event') ?? '';
    if (!['issue_comment', 'issues', 'pull_request'].includes(eventType)) return;
    const p = githubIssueEvent.safeParse(payload);
    if (!p.success || p.data.repository.full_name.toLowerCase() !== config.source.toLowerCase()) {
      return;
    }
    const entity = p.data.issue ?? p.data.pull_request;
    if (!entity) return;
    const eventId = p.data.comment
      ? `${eventType}:${p.data.comment.id}`
      : `${eventType}:${entity.id}`;
    return {
      eventType,
      id: eventId,
      prompt: JSON.stringify({
        action: p.data.action,
        body: (p.data.comment?.body ?? entity.body)?.slice(0, 12_000),
        eventType,
        number: entity.number,
        repository: config.source,
        title: entity.title.slice(0, 1024),
      }),
      thread: String(entity.number),
    };
  }

  if (config.provider === 'slack') {
    const parsed = slackEvent.safeParse(payload);
    if (
      !parsed.success ||
      parsed.data.event.channel !== config.source ||
      parsed.data.event.user === config.self
    ) {
      return;
    }
    const e = parsed.data.event;
    return {
      eventType: 'slack.message',
      id: parsed.data.event_id,
      prompt: e.text.slice(0, 12_000),
      thread: e.thread_ts ?? e.ts,
    };
  }

  if (config.provider === 'telegram') {
    const parsed = telegramUpdate.safeParse(payload);
    if (!parsed.success || String(parsed.data.message.chat.id) !== config.source) return;
    return {
      eventType: 'telegram.message',
      id: String(parsed.data.update_id),
      prompt: parsed.data.message.text.slice(0, 12_000),
      thread: String(parsed.data.message.message_id),
    };
  }

  if (config.provider === 'discord') {
    const parsed = z
      .object({
        channel_id: z.string(),
        content: z.string().min(1),
        id: z.string().min(1),
      })
      .safeParse(payload);
    if (!parsed.success || parsed.data.channel_id !== config.source) return;
    return {
      eventType: 'discord.message',
      id: parsed.data.id,
      prompt: parsed.data.content.slice(0, 12_000),
      thread: parsed.data.channel_id,
    };
  }

  // Generic webhook
  const bodyText = JSON.stringify(payload ?? {}).slice(0, 12_000);
  const id = createHash('sha256')
    .update(bodyText + ':' + (headers.get('x-delivery-id') ?? Date.now()))
    .digest('hex')
    .slice(0, 32);
  return {
    eventType: headers.get('x-event-type') ?? 'webhook.event',
    id,
    prompt: bodyText,
  };
}

export async function receiveHook(id: string, request: Request) {
  if (!/^[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 404 });
  const key = root(id);
  const raw = await db().get(key);
  if (!raw) return new Response(null, { status: 404 });
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  let length = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1024 * 1024) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks);
  const config = JSON.parse(raw) as Stored;
  const secret = await (await KeyVaultsGateKeeper.initWithEnvKey()).decrypt(config.cipher);
  if (
    !secret.wasAuthentic ||
    !signedHook(config.provider, secret.plaintext, request.headers, body)
  ) {
    return new Response(null, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString('utf8'));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (
    config.provider === 'slack' &&
    payload &&
    typeof payload === 'object' &&
    'type' in payload &&
    payload.type === 'url_verification' &&
    'challenge' in payload &&
    typeof payload.challenge === 'string'
  ) {
    return Response.json({ challenge: payload.challenge });
  }
  const event = parseHook(config, request.headers, payload);
  if (!event) return new Response(null, { status: 204 });

  const queued = await db().eval(
    "if redis.call('get',KEYS[1])~=ARGV[1] then return 0 end if redis.call('hexists',KEYS[2],ARGV[2])==1 then return 1 end if redis.call('hlen',KEYS[2])>=1000 then return 0 end redis.call('hset',KEYS[2],ARGV[2],ARGV[3]) return 1",
    2,
    key,
    key + ':queue',
    raw,
    event.id,
    JSON.stringify(event),
  );
  return new Response(null, { status: queued ? 204 : 503 });
}

export async function pollHooks(id: string, ack: string[]) {
  const key = root(id) + ':queue';
  const redis = db();
  if (ack.length) await redis.hdel(key, ...ack);
  const ids = (await redis.hkeys(key)).slice(0, 25);
  if (!ids.length) return [];
  return (await redis.hmget(key, ...ids)).flatMap((value) => (value ? [JSON.parse(value)] : []));
}
