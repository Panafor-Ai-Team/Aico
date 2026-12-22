import { Button, Flexbox, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { Failure, Panel } from '@/features/OrgWorkspace/Controls';
import { workspacePath } from '@/features/OrgWorkspace/policy';
import { orgReportingService as service, type ReportScope } from '@/services/orgReporting';

import { useFetchReport } from './useFetchReport';

type Props = ReportScope & { answerId?: string };
const Recommendations = (scope: Props) => {
  const { t, ready } = useTranslation('orgReporting');
  const { search } = useLocation();
  const [pages, setPages] = useState<string[]>([]);
  const { data, error, revalidate } = useFetchReport('recommendations', service.recommendations, {
    ...scope,
    cursor: pages.at(-1),
  });
  if (error) return <Failure retry={revalidate} />;
  if (!data || !ready) return <SkeletonBar height={80} width={220} />;
  return (
    <Panel title={t('advice.title')}>
      <Text type="secondary">{t('advice.rule')}</Text>
      {data.teamAdvice && (
        <Flexbox gap={4}>
          <Text strong>{t('advice.team')}</Text>
          <Text>{t(`advice.${data.teamAdvice}`)}</Text>
        </Flexbox>
      )}
      {data.members.length === 0 && <Text role="status">{t('advice.empty')}</Text>}
      {data.members.map((member) => (
        <Flexbox
          horizontal
          align="center"
          gap={12}
          justify="space-between"
          key={member.memberId}
          wrap="wrap"
        >
          <Link to={workspacePath(scope.orgId, 'members', search, member.memberId)}>
            {member.name || t('advice.review')}
          </Link>
          <Text>{t(`advice.${member.decision}`)}</Text>
        </Flexbox>
      ))}
      <Flexbox horizontal gap={12}>
        {pages.length > 0 && (
          <Button onClick={() => setPages((p) => p.slice(0, -1))}>{t('advice.previous')}</Button>
        )}
        {data.next && (
          <Button onClick={() => setPages((p) => [...p, data.next!])}>{t('advice.next')}</Button>
        )}
      </Flexbox>
    </Panel>
  );
};

export const OrgRecommendations = (scope: Props) => (
  <Recommendations key={JSON.stringify(scope)} {...scope} />
);
