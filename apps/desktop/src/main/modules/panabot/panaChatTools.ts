import { z } from 'zod';

import type { PanabotScope } from '~common/panabot/contracts';

import type { PanabotManagedModel } from './managedModel';

const findName = 'find_panachat_connectors';
const callName = 'use_panachat_connector';
const connectionScope = z.enum(['current', 'personal']).optional();
const connectionScopeParameter = {
  description:
    'Use personal in a direct chat when the user asks for their own connected service account. Use current for a connection in the active workspace.',
  enum: ['current', 'personal'],
  type: 'string',
};

export const panaChatTools = [
  {
    function: {
      description:
        'Find tools on connected PanaChat accounts. For my GitHub repositories, search "github list repositories" with connectionScope personal and choose the tool for the authenticated user.',
      name: findName,
      parameters: {
        additionalProperties: false,
        properties: { connectionScope: connectionScopeParameter, query: { type: 'string' } },
        required: ['query'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Use a tool from find_panachat_connectors with its input arguments and the same connectionScope as the search. Respect a denied approval and do not repeat the same action.',
      name: callName,
      parameters: {
        additionalProperties: false,
        properties: {
          arguments: { type: 'object' },
          connectionScope: connectionScopeParameter,
          toolId: { type: 'string' },
        },
        required: ['arguments', 'toolId'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const searchInput = z.strictObject({ connectionScope, query: z.string().max(200) });
const callInput = z.strictObject({
  arguments: z.record(z.string(), z.unknown()),
  connectionScope,
  toolId: z.uuid(),
});
const toolResult = z.discriminatedUnion('status', [
  z.object({ content: z.string(), status: z.literal('completed') }),
  z.object({ connector: z.string(), name: z.string(), status: z.literal('approval_required') }),
  z.object({ status: z.enum(['unavailable', 'failed']) }),
]);

export interface ConnectorApproval {
  args: string;
  botName: string;
  connector: string;
  tool: string;
}

export type ApproveConnector = (
  request: ConnectorApproval,
  signal: AbortSignal,
) => Promise<boolean>;

export function isPanaChatTool(name: string) {
  return name === findName || name === callName;
}

export function isPersonalGitHubRepositoryRequest(prompt: string) {
  const text = prompt
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(/[\u064B-\u0652\u200C\u200D]/gu, '')
    .replaceAll('ي', 'ی')
    .replaceAll('ك', 'ک')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .replace(/[.!?؟]+$/u, '')
    .trimEnd();
  return (
    /^(?:please )?(?:list|show(?: me)?|give me) (?:all )?my (?:github )?(?:repos|repositories)(?: (?:on|from) github)?(?: please)?$/u.test(
      text,
    ) ||
    /^(?:liste|affiche|montre-moi) (?:tous )?mes (?:dépôts|repos)(?: github)?$/u.test(text) ||
    /^(?:لطفا )?(?:لیست|فهرست) (?:ریپو|مخزن)(?: ?های?)?(?: (?:github|گیت ?هاب))? من(?:و| رو| را)?(?: (?:بده|بیار|نشان بده|نشون بده))?$/u.test(
      text,
    )
  );
}

function scopeForConnection(
  scope: PanabotScope,
  connection: z.infer<typeof connectionScope>,
  allowPersonal: boolean,
): PanabotScope | undefined {
  if (connection !== 'personal' || !scope.organizationId) return scope;
  if (allowPersonal) return { ownerKey: scope.ownerKey, organizationId: null };
}

export async function executePanaChatTool(
  model: PanabotManagedModel,
  scope: PanabotScope,
  name: string,
  args: string,
  signal: AbortSignal,
  options: {
    allowPersonal: boolean;
    approve: (request: Omit<ConnectorApproval, 'botName'>) => Promise<boolean>;
  },
) {
  if (args.length > 16_000) return '{"status":"invalid_arguments"}';
  let raw: unknown;
  try {
    raw = JSON.parse(args);
  } catch {
    return '{"status":"invalid_arguments"}';
  }
  if (name === findName) {
    const parsed = searchInput.safeParse(raw);
    if (!parsed.success) return '{"status":"invalid_arguments"}';
    const connection = scopeForConnection(
      scope,
      parsed.data.connectionScope,
      options.allowPersonal,
    );
    if (!connection) return '{"status":"unavailable"}';
    try {
      const tools = await model.findConnectorTools(connection, parsed.data.query, signal);
      if (Array.isArray(tools) && tools.length === 0)
        return '{"status":"no_matching_tool","message":"Search again by the service name alone if the first query named a specific action."}';
      return JSON.stringify(tools);
    } catch {
      signal.throwIfAborted();
      return '{"status":"unavailable","message":"PanaChat could not read the available tools. Do not infer that the user has no connection from this error."}';
    }
  }
  const parsed = callInput.safeParse(raw);
  if (!parsed.success) return '{"status":"invalid_arguments"}';
  const connection = scopeForConnection(scope, parsed.data.connectionScope, options.allowPersonal);
  if (!connection) return '{"status":"unavailable"}';
  const input = { args: parsed.data.arguments, toolId: parsed.data.toolId };
  let result = toolResult.parse(await model.callConnectorTool(connection, input, signal));
  if (result.status === 'approval_required') {
    const allowed = await options.approve({
      args: JSON.stringify(input.args, null, 2),
      connector: result.connector,
      tool: result.name,
    });
    signal.throwIfAborted();
    if (!allowed) return '{"status":"declined"}';
    result = toolResult.parse(
      await model.callConnectorTool(connection, { ...input, approved: true }, signal),
    );
  }
  return JSON.stringify(result);
}
