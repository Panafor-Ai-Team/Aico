import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useAgentStore } from '@/store/agent';
import { useHomeStore } from '@/store/home';

/** Refresh cached agent labels before paint without rewriting either replica. */
export const useAgentProfileLocale = (language: string) => {
  const { t } = useTranslation('chat');
  const inboxDescription = t('inbox.desc');
  useLayoutEffect(() => {
    useAgentStore.setState({ agentProfileLocale: language, inboxDescription });
    useHomeStore.setState({ agentProfileLocale: language, inboxDescription });
  }, [language, inboxDescription]);
};
