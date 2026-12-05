import { z } from 'zod';

import type { PanabotScope } from '~common/panabot/contracts';

import type { PanabotManagedModel } from './managedModel';

const findName = 'find_panachat_connectors';
const callName = 'use_panachat_connector';

export const panaChatTools = [
  {
    function: {
      description:
        'Find tools on connected PanaChat accounts by service, tool name or task. Returns tool IDs, input schemas and approval requirements.',
      name: findName,
      parameters: {
        additionalProperties: false,
        properties: { query: { type: 'string' } },
        required: ['query'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Use a tool from find_panachat_connectors with its input arguments. Respect a denied approval and do not repeat the same action.',
      name: callName,
      parameters: {
        additionalProperties: false,
        properties: { arguments: { type: 'object' }, toolId: { type: 'string' } },
        required: ['arguments', 'toolId'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const searchInput = z.strictObject({ query: z.string().max(200) });
const callInput = z.strictObject({
  arguments: z.record(z.string(), z.unknown()),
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

export async function executePanaChatTool(
  model: PanabotManagedModel,
  scope: PanabotScope,
  name: string,
  args: string,
  signal: AbortSignal,
  approve: (request: Omit<ConnectorApproval, 'botName'>) => Promise<boolean>,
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
    try {
      return JSON.stringify(await model.findConnectorTools(scope, parsed.data.query, signal));
    } catch {
      signal.throwIfAborted();
      return '{"status":"unavailable","message":"Open PanaChat Settings > Connectors to check the shared connection."}';
    }
  }
  const parsed = callInput.safeParse(raw);
  if (!parsed.success) return '{"status":"invalid_arguments"}';
  const input = { args: parsed.data.arguments, toolId: parsed.data.toolId };
  let result = toolResult.parse(await model.callConnectorTool(scope, input, signal));
  if (result.status === 'approval_required') {
    const allowed = await approve({
      args: JSON.stringify(input.args, null, 2),
      connector: result.connector,
      tool: result.name,
    });
    signal.throwIfAborted();
    if (!allowed) return '{"status":"declined"}';
    result = toolResult.parse(
      await model.callConnectorTool(scope, { ...input, approved: true }, signal),
    );
  }
  return JSON.stringify(result);
}
