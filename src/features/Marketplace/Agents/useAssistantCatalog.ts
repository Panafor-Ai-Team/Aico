import { useFetchAgentList } from '@/hooks/useFetchAgentList';
import { useQuery } from '@/hooks/useQuery';
import type { AssistantQueryParams } from '@/types/discover';

import { useCommunityAvailable } from '../useCommunityAvailable';

type CatalogQuery = AssistantQueryParams & { group?: string; tab?: string; version?: string };

/** Use one source for browsing, opening and copying assistants, including older bookmarked URLs. */
export const useAssistantCatalog = () => {
  // Direct Marketplace visits have no home sidebar to keep installed copies in sync.
  useFetchAgentList();
  const communityAvailable = useCommunityAvailable();
  const requested = useQuery() as CatalogQuery;
  const query: CatalogQuery = communityAvailable
    ? requested
    : { ...requested, group: undefined, source: 'legacy', tab: 'public' };
  return { communityAvailable, query };
};
