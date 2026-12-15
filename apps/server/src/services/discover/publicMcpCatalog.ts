import {
  type ConnectorCategory,
  getOfficialMcpServerById,
  OFFICIAL_MCP_SERVERS,
} from '@lobechat/const';
import {
  type DiscoverMcpDetail,
  type DiscoverMcpItem,
  McpCategory,
  type McpConnection,
  McpConnectionType,
  type McpListResponse,
  type McpQueryParams,
} from '@lobechat/types';
import type { CategoryItem } from '@lobehub/market-sdk';

// Keep public endpoints first. Vendor-authorized servers use the same HTTP
// transport but must finish the connector OAuth flow before listing tools.
const servers = [...OFFICIAL_MCP_SERVERS].sort(
  (a, b) => Number(a.auth === 'oauth') - Number(b.auth === 'oauth'),
);
const categories: Record<ConnectorCategory, McpCategory> = {
  automation: McpCategory.Tools,
  coding: McpCategory.Developer,
  communication: McpCategory.Social,
  data: McpCategory.Developer,
  design: McpCategory.Tools,
  documents: McpCategory.Productivity,
  finance: McpCategory.StocksFinance,
  other: McpCategory.Tools,
  productivity: McpCategory.Productivity,
  research: McpCategory.WebSearch,
  sales: McpCategory.Business,
};

// The catalog date describes the bundled registry revision, not a vendor release.
const catalogDate = '2026-11-23T07:33:07Z';
const entries = servers.map(
  ({ author, category, description, icon, identifier, label, url }) =>
    ({
      author,
      category: categories[category],
      connectionType: 'remote' as const,
      createdAt: catalogDate,
      description,
      haveCloudEndpoint: false,
      icon,
      identifier,
      isOfficial: true,
      manifestUrl: url,
      name: label,
      updatedAt: catalogDate,
    }) satisfies DiscoverMcpItem,
);

const search = (q?: string) => {
  const query = q?.trim().toLowerCase();
  return query
    ? entries.filter(({ identifier, name, author, description }) =>
        [identifier, name, author, description].some((field) =>
          field.toLowerCase().includes(query),
        ),
      )
    : entries;
};

export const publicMcpCategories = (q?: string): CategoryItem[] => {
  const counts = new Map<string, number>();
  for (const { category } of search(q)) counts.set(category, (counts.get(category) ?? 0) + 1);
  return Array.from(counts, ([category, count]) => ({ category, count }));
};

export const publicMcpList = (params: McpQueryParams = {}): McpListResponse => {
  const { category, connectionType, q } = params;
  const currentPage = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.max(1, Math.floor(params.pageSize ?? 20));
  const offset = (currentPage - 1) * pageSize;
  const matches = connectionType === McpConnectionType.stdio ? [] : search(q);
  const items =
    !category || category === McpCategory.All || category === McpCategory.Discover
      ? matches
      : matches.filter((item) => item.category === category);
  return {
    categories: [...new Set(matches.map((item) => item.category))],
    currentPage,
    items: items.slice(offset, offset + pageSize),
    pageSize,
    totalCount: items.length,
    totalPages: Math.ceil(items.length / pageSize),
  };
};

export const publicMcpDetail = (identifier: string): DiscoverMcpDetail | undefined => {
  const entry = entries.find((item) => item.identifier === identifier);
  const server = getOfficialMcpServerById(identifier);
  if (!entry || !server) return;
  const { author, manifestUrl, ...item } = entry;
  // The registry's transport type omits the auth metadata our installer reads.
  const connection = {
    auth: { type: server.auth === 'oauth' ? 'oauth2' : 'none' },
    type: 'http',
    url: manifestUrl,
  } satisfies McpConnection;
  return {
    ...item,
    author: { name: author },
    deploymentOptions: [
      {
        connection,
        installationMethod: 'none',
        isRecommended: true,
      },
    ],
    overview: { readme: item.description },
    related: entries
      .filter((e) => e.category === item.category && e.identifier !== identifier)
      .slice(0, 6),
    version: '1.0.0',
    versions: [],
  };
};
