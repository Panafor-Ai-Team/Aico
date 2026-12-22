import { Button, createModal, Flexbox, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import { Chat } from './Chat';

export default function AssignedSidebar() {
  const actor = useUserStore(userProfileSelectors.userId);
  const { t, ready } = useTranslation('orgAssistants');
  const { data, error } = useClientDataSWR(
    actor ? ['org-assigned-sidebar', actor] : null,
    () => lambdaClient.organization.listMyAssignedAssistants.query(),
    {
      focusThrottleInterval: 0,
      keepPreviousData: false,
      shouldRetryOnError: false,
    },
  );
  if (error || !data || !ready || (!data.assigned.length && !data.hasHistory)) return null;
  return (
    <Flexbox gap={4} paddingBlock={8} paddingInline={12}>
      {data.assigned.length > 0 && (
        <>
          <Text strong type="secondary">
            {t('assigned')}
          </Text>
          {data.assigned.map((a) => (
            <Link
              key={a.id}
              to={'/org/' + encodeURIComponent(a.orgId) + '/assistants?assistantId=' + a.id}
            >
              <Text ellipsis dir="auto">
                {a.name}
              </Text>
            </Link>
          ))}
        </>
      )}
      {data.hasHistory && (
        <Button
          size="small"
          type="text"
          onClick={() =>
            createModal({
              title: t('history'),
              content: <Chat />,
              footer: null,
              width: 'min(92vw,640px)',
            })
          }
        >
          {t('history')}
        </Button>
      )}
    </Flexbox>
  );
}
