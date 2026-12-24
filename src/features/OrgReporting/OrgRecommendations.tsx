import { Block, Button, Empty, Flexbox, Icon, Tag, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { LightbulbIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { Failure, Panel, Person } from '@/features/OrgWorkspace/Controls';
import { workspacePath } from '@/features/OrgWorkspace/policy';
import { orgStyles } from '@/features/OrgWorkspace/styles';
import { orgReportingService as service, type ReportScope } from '@/services/orgReporting';

import { useFetchReport } from './useFetchReport';

const decisionColor = (decision: string) => {
  if (decision === 'increase') return 'gold';
  if (decision === 'reclaim') return 'blue';
  if (decision === 'stable') return 'green';
  return undefined;
};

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
    <Panel description={t('advice.rule')} title={t('advice.title')}>
      {data.teamAdvice && (
        <Block padding={14} variant="filled">
          <Flexbox horizontal align="start" gap={10}>
            <Icon
              color={cssVar.colorWarning}
              icon={LightbulbIcon}
              size={18}
              style={{ flex: 'none', marginTop: 2 }}
            />
            <Flexbox gap={2} style={{ minWidth: 0 }}>
              <Text strong fontSize={13}>
                {t('advice.team')}
              </Text>
              <Text fontSize={13} type="secondary">
                {t(`advice.${data.teamAdvice}`)}
              </Text>
            </Flexbox>
          </Flexbox>
        </Block>
      )}
      {data.members.length === 0 ? (
        <Empty icon={LightbulbIcon} title={t('advice.empty')} />
      ) : (
        <Flexbox gap={10}>
          {data.members.map((member) => {
            const memberUrl = workspacePath(scope.orgId, 'members', search, member.memberId);
            return (
              <Block gap={10} key={member.memberId} padding={14} variant="outlined">
                <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
                  <Person name={member.name || t('advice.review')} size={30} to={memberUrl} />
                  <Flexbox horizontal align="center" gap={8} wrap="wrap">
                    <Tag color={decisionColor(member.decision)} size="small">
                      {t(`advice.${member.decision}`)}
                    </Tag>
                    <Link to={memberUrl}>
                      <Button size="small">{t('advice.review')}</Button>
                    </Link>
                  </Flexbox>
                </Flexbox>
              </Block>
            );
          })}
        </Flexbox>
      )}
      {(pages.length > 0 || data.next) && (
        <Flexbox horizontal className={orgStyles.surface} gap={12}>
          {pages.length > 0 && (
            <Button size="small" onClick={() => setPages((p) => p.slice(0, -1))}>
              {t('advice.previous')}
            </Button>
          )}
          {data.next && (
            <Button size="small" onClick={() => setPages((p) => [...p, data.next!])}>
              {t('advice.next')}
            </Button>
          )}
        </Flexbox>
      )}
    </Panel>
  );
};

export const OrgRecommendations = (scope: Props) => (
  <Recommendations key={JSON.stringify(scope)} {...scope} />
);
