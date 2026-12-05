import { z } from 'zod';

const legacyTool = z.object({
  crudType: z.literal('read'),
  description: z.string().nullish(),
  id: z.uuid(),
  inputSchema: z.record(z.string(), z.unknown()).nullish(),
  permission: z.enum(['auto', 'needs_approval']),
  toolName: z.string().min(1),
});

const legacyConnector = z.object({
  agentId: z.string().nullish(),
  identifier: z.string().min(1),
  isEnabled: z.literal(true),
  mcpConnectionType: z.string().nullish(),
  mcpServerUrl: z.string().nullish(),
  metadata: z
    .object({
      composio: z.object({ connectedAccountId: z.string().min(1) }).nullish(),
      mountedByAgentId: z.string().nullish(),
    })
    .nullish(),
  name: z.string(),
  status: z.literal('connected'),
  tools: z.array(z.unknown()),
  workspaceId: z.string().nullish(),
});

export interface CompatibleConnectorTool {
  connector: string;
  description: string;
  id: string;
  identifier: string;
  name: string;
  parameters: Record<string, unknown>;
  requiresApproval: boolean;
  transport: 'composio' | 'mcp';
}

export const authenticatedGitHubRepositories =
  'GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER';

export function readCompatibleConnectorTools(response: unknown): CompatibleConnectorTool[] {
  return z
    .array(z.unknown())
    .parse(response)
    .flatMap((value) => {
      const parsed = legacyConnector.safeParse(value);
      if (!parsed.success) return [];
      const connector = parsed.data;
      if (connector.agentId || connector.workspaceId || connector.metadata?.mountedByAgentId)
        return [];

      const transport =
        connector.mcpConnectionType === 'http' && connector.mcpServerUrl
          ? 'mcp'
          : connector.metadata?.composio
            ? 'composio'
            : undefined;
      if (!transport) return [];
      return connector.tools.flatMap((candidate) => {
        const tool = legacyTool.safeParse(candidate);
        if (!tool.success) return [];
        return [
          {
            connector: connector.name,
            description: tool.data.description?.slice(0, 500) ?? '',
            id: tool.data.id,
            identifier: connector.identifier,
            name: tool.data.toolName,
            parameters: tool.data.inputSchema ?? {},
            requiresApproval: tool.data.permission === 'needs_approval',
            transport,
          },
        ];
      });
    });
}

export function findCompatibleConnectorTools(tools: CompatibleConnectorTool[], query: string) {
  const terms = query
    .toLowerCase()
    .split(/[\s_]+/u)
    .filter(Boolean);
  return tools
    .filter((tool) => {
      const text = [tool.connector, tool.identifier, tool.name, tool.description]
        .join(' ')
        .toLowerCase()
        .replaceAll('_', ' ');
      return terms.every((term) => text.includes(term));
    })
    .sort(
      (a, b) =>
        Number(b.name === authenticatedGitHubRepositories) -
        Number(a.name === authenticatedGitHubRepositories),
    )
    .slice(0, 8)
    .map(({ identifier: _identifier, transport: _transport, ...tool }) => tool);
}

const processedResult = z.object({
  content: z.string(),
  state: z.object({ isError: z.boolean().optional() }).optional(),
  success: z.boolean().optional(),
});

const repository = z.object({
  full_name: z.string(),
  html_url: z.string().optional(),
  private: z.boolean().optional(),
});

const connectorContentLimit = 8_000;

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

function readRepositoryRows(content: string) {
  if (!content.trim()) return [];
  // Composio serializes top-level arrays as one JSON object per line.
  let value = parseJson(content) ?? content.trim().split('\n').map(parseJson);
  const envelope = z.record(z.string(), z.unknown());
  for (let level = 0; level < 5; level++) {
    const rows = z.array(repository).safeParse(value);
    const single = repository.safeParse(value);
    const repositories = rows.success ? rows.data : single.success ? [single.data] : undefined;
    if (repositories) return repositories;
    const wrapper = envelope.safeParse(value);
    if (!wrapper.success) break;
    value =
      wrapper.data.repositories ??
      wrapper.data.response_data ??
      wrapper.data.items ??
      wrapper.data.data;
  }
}

function repositoryPage(content: string) {
  const repositories = readRepositoryRows(content);
  if (!repositories) return content;
  const formatted = JSON.stringify({ repositories });
  if (formatted.length <= connectorContentLimit) return formatted;
  const names: string[] = [];
  let length = '{"repositories":[],"truncated":false}'.length;
  for (const { full_name } of repositories) {
    length += JSON.stringify(full_name).length + 1;
    if (length > connectorContentLimit) break;
    names.push(full_name);
  }
  return JSON.stringify({ repositories: names, truncated: names.length < repositories.length });
}

function readConnectorContent(result: unknown) {
  const parsed = processedResult.safeParse(result);
  if (!parsed.success || parsed.data.success === false || parsed.data.state?.isError) return;
  return parsed.data.content;
}

export function readGitHubRepositoryNames(result: unknown) {
  const content = readConnectorContent(result);
  if (content === undefined) return;
  const repositories = readRepositoryRows(content);
  if (!repositories) return;
  const names = repositories.map(({ full_name }) => full_name);
  if (names.some((name) => !/^[\w.-]+\/[\w.-]+$/u.test(name))) return;
  return [...new Set(names)];
}

export function readCompatibleConnectorResult(name: string, result: unknown) {
  const raw = readConnectorContent(result);
  if (raw === undefined) return { status: 'failed' } as const;
  const content = name === authenticatedGitHubRepositories ? repositoryPage(raw) : raw;
  return { content: content.slice(0, connectorContentLimit), status: 'completed' } as const;
}
