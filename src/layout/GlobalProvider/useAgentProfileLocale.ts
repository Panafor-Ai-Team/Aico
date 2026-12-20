import { useLayoutEffect } from 'react';

import { useAgentStore } from '@/store/agent';
import { useHomeStore } from '@/store/home';

/** Refresh cached agent labels before paint without rewriting either replica. */
export const useAgentProfileLocale = (language: string) => {
  useLayoutEffect(() => {
    useAgentStore.setState({ agentProfileLocale: language });
    useHomeStore.setState({ agentProfileLocale: language });
  }, [language]);
};
