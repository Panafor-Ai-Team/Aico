import { createHash } from 'node:crypto';

import type { ActionDraft, ActionProvider, ActionTarget } from '~common/panabot/integrations';

import { label, object, providerJson } from './providers';

interface CapturedTarget extends ActionTarget {
  address: string;
}
const providers = new Set(['github', 'slack', 'discord', 'telegram']);
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const snowflake = /^\d{6,20}$/;
const validText = (text: unknown, maximum: number) =>
  typeof text === 'string' &&
  Boolean(text.trim()) &&
  text.length <= maximum &&
  !/\p{Cc}/u.test(text.replaceAll(/[\t\n\r]/g, ''));

export function actionProvider(value: unknown): ActionProvider {
  if (typeof value !== 'string' || !providers.has(value))
    throw new Error('PANABOT_CATALOG_UNAVAILABLE');
  return value as ActionProvider;
}

export function validateDraft(draft: ActionDraft) {
  actionProvider(draft.provider);
  if (
    !uuid.test(draft.id) ||
    typeof draft.targetId !== 'string' ||
    !draft.targetId.length ||
    draft.targetId.length > 100
  )
    throw new Error('PANABOT_ACTION_INVALID');
  if (!validText(draft.body, draft.provider === 'discord' ? 2000 : 4000))
    throw new Error('PANABOT_ACTION_INVALID');
  if (
    draft.provider === 'github'
      ? !validText(draft.title, 180) || /[\r\n]/.test(draft.title)
      : draft.title !== ''
  )
    throw new Error('PANABOT_ACTION_INVALID');
}

function address(token: string) {
  if (!/^\d{5,20}:[\w-]+$/.test(token)) throw new Error('PANABOT_PROVIDER_AUTH');
  return 'https://api.telegram.org/bot' + token + '/';
}

function items(value: unknown) {
  if (!Array.isArray(value)) throw new Error('PANABOT_PROVIDER_RESPONSE');
  return value.slice(0, 100).map(object);
}

function sanitizedTargets(values: CapturedTarget[]) {
  const unique = new Map<string, CapturedTarget>();
  for (const value of values) if (value.label && !unique.has(value.id)) unique.set(value.id, value);
  return [...unique.values()];
}

export class IntegrationActions {
  private readonly targets = new Map<string, Map<string, { at: number; target: CapturedTarget }>>();
  private readonly generations = new Map<string, number>();
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  private target(binding: string, id: string, collection: boolean) {
    const entry = this.targets.get(binding)?.get(id);
    if (!entry || entry.target.collection !== collection || Date.now() - entry.at > 10 * 60_000)
      throw new Error('PANABOT_TARGET_EXPIRED');
    return entry.target;
  }

  getTarget(binding: string, id: string) {
    return this.target(binding, id, false);
  }

  async enumerate(
    binding: string,
    provider: ActionProvider,
    credential: string,
    collection?: string,
    signal?: AbortSignal,
  ): Promise<ActionTarget[]> {
    if (collection !== undefined && provider !== 'discord')
      throw new Error('PANABOT_TARGET_EXPIRED');
    const generation = (this.generations.get(binding) ?? 0) + 1;
    this.generations.set(binding, generation);
    const headers = { 'Authorization': 'Bearer ' + credential, 'User-Agent': 'PanaChat-Desktop' };
    const read = (url: string, auth: HeadersInit = headers) =>
      providerJson(this.fetcher, url, { headers: auth, signal });
    let targets: CapturedTarget[];
    switch (provider) {
      case 'github': {
        const data = items(
          await read('https://api.github.com/user/repos?sort=updated&per_page=50'),
        );
        targets = data.flatMap((repo) => {
          const rights = object(repo.permissions);
          if (
            repo.archived ||
            repo.has_issues !== true ||
            ![rights.admin, rights.maintain, rights.push, rights.triage].includes(true)
          )
            return [];
          const fullName = label(repo.full_name, credential);
          const id = String(repo.id);
          if (
            !/^\d+$/.test(id) ||
            !/^[\w-]+\/[\w.-]+$/.test(fullName) ||
            ['.', '..'].includes(fullName.split('/')[1])
          )
            return [];
          return [{ address: fullName, collection: false, id, label: fullName }];
        });
        break;
      }
      case 'slack': {
        let data = object(
          await read(
            'https://slack.com/api/conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=100',
          ),
        );
        if (data.ok !== true && data.error === 'missing_scope')
          data = object(
            await read(
              'https://slack.com/api/conversations.list?types=public_channel&exclude_archived=true&limit=100',
            ),
          );
        if (data.ok !== true) throw new Error('PANABOT_PROVIDER_AUTH');
        targets = items(data.channels).flatMap((channel) => {
          const id = String(channel.id);
          return channel.is_member === true &&
            !channel.is_archived &&
            /^[CG][A-Z\d]{5,30}$/.test(id)
            ? [{ address: id, collection: false, id, label: label(channel.name, credential) }]
            : [];
        });
        break;
      }
      case 'discord': {
        const guild = collection === undefined ? undefined : this.target(binding, collection, true);
        const url = guild
          ? 'https://discord.com/api/v10/guilds/' + guild.address + '/channels'
          : 'https://discord.com/api/v10/users/@me/guilds?limit=50';
        targets = items(await read(url, { Authorization: 'Bot ' + credential })).flatMap((item) => {
          const id = String(item.id);
          if (!snowflake.test(id) || (guild && item.type !== 0 && item.type !== 5)) return [];
          const name = label(item.name, credential);
          if (!name) return [];
          return [
            {
              address: id,
              collection: !guild,
              id,
              label: guild ? guild.label + ' / ' + name : name,
            },
          ];
        });
        break;
      }
      case 'telegram': {
        const response = object(
          await read(address(credential) + 'getUpdates?timeout=0&limit=50', {}),
        );
        if (response.ok !== true) throw new Error('PANABOT_PROVIDER_AUTH');
        targets = items(response.result).flatMap((update) => {
          const chat = object(object(update.message ?? update.channel_post).chat);
          const id = String(chat.id);
          const display = chat.title ?? chat.username ?? chat.first_name;
          if (
            !/^-?\d{1,17}$/.test(id) ||
            !['private', 'group', 'supergroup', 'channel'].includes(String(chat.type))
          )
            return [];
          return [{ address: id, collection: false, id, label: label(display, credential) }];
        });
        break;
      }
    }
    if (signal?.aborted) throw new Error('PANABOT_WORKSPACE_CLOSED');
    if (this.generations.get(binding) !== generation) throw new Error('PANABOT_TARGET_EXPIRED');
    const unique = sanitizedTargets(targets);
    const map = this.targets.get(binding) ?? new Map();
    for (const [id, entry] of map)
      if (!collection || !entry.target.collection || Date.now() - entry.at > 600_000)
        map.delete(id);
    for (const target of unique) map.set(target.id, { at: Date.now(), target });
    this.targets.set(binding, map);
    return unique.map(({ id, label, collection }) => ({ collection, id, label }));
  }

  async send(binding: string, draft: ActionDraft, credential: string, signal: AbortSignal) {
    const target = this.getTarget(binding, draft.targetId);
    const headers = {
      'Authorization': 'Bearer ' + credential,
      'Content-Type': 'application/json',
      'User-Agent': 'PanaChat-Desktop',
    };
    const post = async (url: string, data: object, auth: HeadersInit = headers) =>
      object(
        await providerJson(this.fetcher, url, {
          body: JSON.stringify(data),
          headers: auth,
          method: 'POST',
          signal,
        }),
      );
    switch (draft.provider) {
      case 'github': {
        const response = await post('https://api.github.com/repos/' + target.address + '/issues', {
          body: draft.body,
          title: draft.title,
        });
        if (!Number.isSafeInteger(response.number)) throw new Error('PANABOT_ACTION_UNCERTAIN');
        break;
      }
      case 'slack': {
        const response = await post('https://slack.com/api/chat.postMessage', {
          channel: target.address,
          client_msg_id: draft.id,
          link_names: false,
          mrkdwn: false,
          text: draft.body,
          unfurl_links: false,
          unfurl_media: false,
        });
        if (response.ok === false) {
          const reason = String(response.error);
          if (
            [
              'invalid_auth',
              'token_revoked',
              'account_inactive',
              'missing_scope',
              'not_authed',
            ].includes(reason)
          )
            throw new Error('PANABOT_PROVIDER_AUTH');
          if (reason === 'ratelimited') throw new Error('PANABOT_PROVIDER_LIMIT');
          if (
            [
              'channel_not_found',
              'not_in_channel',
              'is_archived',
              'msg_too_long',
              'no_text',
              'restricted_action',
              'restricted_action_read_only_channel',
            ].includes(reason)
          )
            throw new Error('PANABOT_PROVIDER_REJECTED');
          throw new Error('PANABOT_ACTION_UNCERTAIN');
        }
        if (
          response.ok !== true ||
          response.channel !== target.address ||
          typeof response.ts !== 'string'
        )
          throw new Error('PANABOT_ACTION_UNCERTAIN');
        break;
      }
      case 'discord': {
        const nonce = createHash('sha256').update(draft.id).digest('hex').slice(0, 20);
        const response = await post(
          'https://discord.com/api/v10/channels/' + target.address + '/messages',
          { allowed_mentions: { parse: [] }, content: draft.body, enforce_nonce: true, nonce },
          { ...headers, Authorization: 'Bot ' + credential },
        );
        if (response.channel_id !== target.address || !snowflake.test(String(response.id)))
          throw new Error('PANABOT_ACTION_UNCERTAIN');
        break;
      }
      case 'telegram': {
        const response = await post(
          address(credential) + 'sendMessage',
          {
            chat_id: target.address,
            link_preview_options: { is_disabled: true },
            text: draft.body,
          },
          { 'Content-Type': 'application/json' },
        );
        if (response.ok === false && [400, 403, 404].includes(Number(response.error_code)))
          throw new Error('PANABOT_PROVIDER_REJECTED');
        const result = object(response.result);
        if (
          response.ok !== true ||
          !Number.isSafeInteger(result.message_id) ||
          String(object(result.chat).id) !== target.address
        )
          throw new Error('PANABOT_ACTION_UNCERTAIN');
      }
    }
  }
}
