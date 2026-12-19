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
      // QA C01/C04: mirror the server's connectorTransport exclusions — only
      // agent-scoped rows are hidden. Workspace connectors stay visible so a
      // team calendar connected in PanaChat is also listed for PanaBot.
      if (connector.agentId || connector.metadata?.mountedByAgentId) return [];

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

export interface ConnectedConnectorSummary {
  identifier: string;
  name: string;
  sampleTools: string[];
  toolCount: number;
}

export function summarizeCompatibleConnectors(
  tools: CompatibleConnectorTool[],
): ConnectedConnectorSummary[] {
  const byConnector = new Map<string, { identifier: string; name: string; tools: string[] }>();
  for (const tool of tools) {
    const key = tool.identifier.toLowerCase();
    const existing = byConnector.get(key) ?? {
      identifier: tool.identifier,
      name: tool.connector,
      tools: [],
    };
    existing.tools.push(tool.name);
    byConnector.set(key, existing);
  }
  return [...byConnector.values()]
    .map(({ identifier, name, tools: list }) => ({
      identifier,
      name,
      sampleTools: list.slice(0, 6),
      toolCount: list.length,
    }))
    .slice(0, 40);
}

export function findCompatibleConnectorTools(tools: CompatibleConnectorTool[], query: string) {
  const normalizedQuery = query.toLowerCase().trim();
  const terms = normalizedQuery.split(/[\s_,/-]+/u).filter(Boolean);
  const scored = tools.flatMap((tool) => {
    const nameText = `${tool.connector} ${tool.identifier} ${tool.name}`
      .toLowerCase()
      .replaceAll('_', ' ');
    const fullText = `${nameText} ${tool.description}`.toLowerCase();
    let score = 1;
    if (terms.length > 0) {
      let matched = 0;
      let nameHits = 0;
      for (const term of terms) {
        if (nameText.includes(term)) {
          matched++;
          nameHits++;
        } else if (fullText.includes(term)) {
          matched++;
        }
      }
      if (matched === 0) return [];
      const allMatch = matched === terms.length;
      if (!allMatch && terms.length <= 2) return [];
      score = (allMatch ? 100 : 10 * matched) + nameHits * 15;
      if (tool.name.toLowerCase() === normalizedQuery) score += 200;
    }
    if (tool.name === authenticatedGitHubRepositories) score += 10;
    return [{ score, tool }];
  });
  return scored
    .toSorted((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, 25)
    .map(({ tool: { identifier: _identifier, transport: _transport, ...rest } }) => rest);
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
