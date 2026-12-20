import { memo } from 'react';

import { useHomeStore } from '@/store/home';
import { homeAgentListSelectors } from '@/store/home/selectors';

import { useAgentSearch } from '../Layout/AgentSearchContext';
import SkeletonList from '../SkeletonList';
import { AgentSearchList } from './AgentSearchList';

const SearchMode = memo(() => {
  const { keywords: sessionSearchKeywords } = useAgentSearch();
  const useSearchAgents = useHomeStore((s) => s.useSearchAgents);

  const keyword = sessionSearchKeywords?.trim() || '';
  const { data, isLoading } = useSearchAgents(keyword || undefined);
  const results = useHomeStore(homeAgentListSelectors.searchResults(data, keyword));

  return isLoading ? <SkeletonList /> : <AgentSearchList dataSource={results} />;
});

SearchMode.displayName = 'SessionSearchMode';

export default SearchMode;
