import { DEFAULT_DISCOVER_ASSISTANT_ITEM } from '@lobechat/const';
import { productLink } from '@lobechat/const/url';
import {
  type AssistantListResponse,
  type AssistantMarketSource,
  type AssistantQueryParams,
  type DiscoverAssistantDetail,
  type DiscoverAssistantItem,
  type IdentifiersResponse,
} from '@lobechat/types';
import { AssistantCategory, AssistantSorts } from '@lobechat/types';
import { type CategoryItem, type CategoryListQuery } from '@lobehub/market-sdk';
import dayjs from 'dayjs';
import { countBy, merge } from 'es-toolkit/compat';

import { normalizeLocale } from '@/locales/resources';

import type { DiscoverService } from './index';
import { log } from './utils';

export const isLegacySource = (source?: AssistantMarketSource) => source === 'legacy';

export const legacyGetAssistantListRaw = async (
  service: DiscoverService,
  locale?: string,
): Promise<DiscoverAssistantItem[]> => {
  log('legacyGetAssistantListRaw: locale=%s', locale);
  const normalizedLocale = normalizeLocale(locale);
  const list = await service.assistantStore.getAgentIndex(normalizedLocale);
  if (!list || !Array.isArray(list)) {
    log('legacyGetAssistantListRaw: no valid list found, returning empty array');
    return [];
  }
  const result = list.map(({ meta, ...item }) => {
    const entry = { ...item, ...meta };
    return {
      ...entry,
      avatar: productLink(entry.avatar),
      homepage: productLink(entry.homepage) ?? '',
    };
  });
  log('legacyGetAssistantListRaw: returning %d items', result.length);
  return result;
};

// Search params arrive decoded by the router. A literal % is valid search text.
const searchAssistants = (list: DiscoverAssistantItem[], q?: string) => {
  const term = q?.trim().toLowerCase();
  if (!term) return list;

  return list.filter((item) =>
    [item.author, item.title, item.description, item.tags]
      .flat()
      .filter(Boolean)
      .join(',')
      .toLowerCase()
      .includes(term),
  );
};

const countCategories = (list: DiscoverAssistantItem[]): CategoryItem[] =>
  Object.entries(
    countBy(
      list.filter((item) => !!item.category),
      (item) => item.category,
    ),
  ).map(([category, count]) => ({ category, count }));

export const legacyGetAssistantCategories = async (
  service: DiscoverService,
  params: CategoryListQuery = {},
): Promise<CategoryItem[]> => {
  const list = await legacyGetAssistantListRaw(service, params.locale);
  const result = countCategories(searchAssistants(list, params.q));
  log('legacyGetAssistantCategories: returning %d categories', result.length);
  return result;
};

export const legacyGetAssistantDetail = async (
  service: DiscoverService,
  params: {
    identifier: string;
    locale?: string;
    version?: string;
  },
): Promise<DiscoverAssistantDetail | undefined> => {
  log('legacyGetAssistantDetail: params=%O', params);
  const { locale, identifier } = params;
  const normalizedLocale = normalizeLocale(locale);
  const data = await service.assistantStore.getAgent(identifier, normalizedLocale);
  if (!data) {
    log('legacyGetAssistantDetail: assistant not found for identifier=%s', identifier);
    return;
  }
  const { meta, ...item } = data;
  const assistant = merge(structuredClone(DEFAULT_DISCOVER_ASSISTANT_ITEM), { ...item, ...meta });
  const list = await service.getAssistantList({
    category: assistant.category,
    includeAgentGroup: true,
    locale,
    page: 1,
    pageSize: 7,
    source: 'legacy',
  });
  const result = {
    ...assistant,
    avatar: productLink(assistant.avatar),
    homepage: productLink(assistant.homepage) ?? '',
    related: list.items.filter((item) => item.identifier !== assistant.identifier).slice(0, 6),
  };
  log('legacyGetAssistantDetail: returning assistant with %d related items', result.related.length);
  return result;
};

export const legacyGetAssistantIdentifiers = async (
  service: DiscoverService,
): Promise<IdentifiersResponse> => {
  log('legacyGetAssistantIdentifiers: fetching identifiers');
  const list = await legacyGetAssistantListRaw(service);
  const result = list.map((item) => {
    return {
      identifier: item.identifier,
      lastModified: item.createdAt,
    };
  });
  log('legacyGetAssistantIdentifiers: returning %d identifiers', result.length);
  return result;
};

export const legacyGetAssistantList = async (
  service: DiscoverService,
  params: AssistantQueryParams = {},
): Promise<AssistantListResponse> => {
  log('legacyGetAssistantList: params=%O', params);
  const {
    locale,
    category,
    order = 'desc',
    page = 1,
    pageSize = 20,
    q,
    sort = AssistantSorts.Recommended,
    ownerId,
  } = params;
  const currentPage = Number(page) || 1;
  const currentPageSize = Number(pageSize) || 20;

  if (ownerId) {
    log('legacyGetAssistantList: ownerId filter not supported in legacy source');
    return {
      currentPage,
      items: [],
      pageSize: currentPageSize,
      totalCount: 0,
      totalPages: 0,
    };
  }

  let list = searchAssistants(await legacyGetAssistantListRaw(service, locale), q);
  const categoryCounts = params.includeCategoryCounts ? countCategories(list) : undefined;
  if (category && category !== AssistantCategory.All && category !== AssistantCategory.Discover) {
    list = list.filter((item) => item.category === category);
  }

  if (sort) {
    log('legacyGetAssistantList: sorting by %s %s', sort, order);
    switch (sort) {
      case AssistantSorts.UpdatedAt: {
        // Legacy source doesn't have updatedAt, fallback to createdAt
        list = list.sort((a, b) => {
          if (order === 'asc') {
            return dayjs(a.createdAt).unix() - dayjs(b.createdAt).unix();
          } else {
            return dayjs(b.createdAt).unix() - dayjs(a.createdAt).unix();
          }
        });
        break;
      }
      default: {
        // Legacy source doesn't support these sorts (MostUsage, HaveSkills, Recommended), keep original order
        break;
      }
    }
  }

  const start = (currentPage - 1) * currentPageSize;
  const end = currentPage * currentPageSize;
  const result = {
    ...(categoryCounts && { categoryCounts }),
    currentPage,
    items: list.slice(start, end),
    pageSize: currentPageSize,
    totalCount: list.length,
    totalPages: Math.ceil(list.length / currentPageSize),
  };
  log(
    'legacyGetAssistantList: returning page %d/%d with %d items',
    currentPage,
    result.totalPages,
    result.items.length,
  );
  return result;
};
