import { ActionIcon, Badge, CopyButton, Flexbox, Select, Tag, Text } from '@lobehub/ui';
import { RefreshCwIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';
import MobileHeaderNav from '@/features/NavHeader/MobileHeaderNav';

import { NotificationBell } from './Notifications';
import { destinations, isWorkspaceManager, type Section, workspacePath } from './policy';
import { useOrgSeen } from './seen';
import { orgStyles } from './styles';
import type { Workspace } from './types';
import { UnitSwitcher } from './unit';

const labels = {
  'overview': 'org.tabs.overview',
  'ai-manager': 'workspace.ai',
  'teams': 'org.tabs.teams',
  'members': 'org.tabs.members',
  'assistants': 'workspace.assistants',
  'finance': 'workspace.finance',
  'settings': 'org.tabs.settings',
  'me': 'org.myQuota',
} as const;

export const titleKey = (section: Section, manager = true) =>
  section === 'finance' && !manager ? 'workspace.financeTeam' : labels[section];

const viewerRoleKey = (data: Workspace) => {
  if (data.role === 'owner') return 'workspace.owner';
  if (data.role === 'admin') return 'org.role.admin';
  if (data.managedTeamIds.length > 0) return 'workspace.role.teamAdmin';
  return 'org.role.member';
};

export function WorkspaceHeader({
  data,
  orgId,
  orgName,
  orgs,
  drawer,
  search,
  refresh,
  loading,
}: {
  data?: Workspace;
  orgId: string;
  orgName?: string;
  orgs: { name: string; id: string }[];
  drawer: boolean;
  search: string;
  refresh: () => void;
  loading: boolean;
}) {
  const { t } = useTranslation('aico');
  const navigate = useNavigate();
  return (
    <header className={orgStyles.masthead}>
      <Flexbox horizontal align="center" gap={8}>
        {drawer && <MobileHeaderNav />}
        <div>
          <h1 className={orgStyles.h1}>{t('org.title')}</h1>
          {data && isWorkspaceManager(data) && (
            <p className={orgStyles.subtitle}>{t('workspace.overviewSubtitle')}</p>
          )}
        </div>
      </Flexbox>
      <Flexbox
        horizontal
        align="center"
        gap={6}
        style={{ minWidth: 0, maxWidth: '100%' }}
        wrap="wrap"
      >
        {orgs.length > 1 ? (
          <Select
            aria-label={t('org.title')}
            options={orgs.map((item) => ({ label: item.name, value: item.id }))}
            style={{ width: 170 }}
            value={orgId}
            onChange={(value) => {
              if (value && value !== orgId) navigate('/org/' + encodeURIComponent(String(value)));
            }}
          />
        ) : (
          <Text strong className={orgStyles.orgName} title={orgName}>
            {orgName}
          </Text>
        )}
        {data && <Tag size="small">{t(viewerRoleKey(data))}</Tag>}
        {orgId && (
          <Flexbox horizontal align="center" dir="ltr" gap={2}>
            <bdi className={orgStyles.orgCode} title={orgId}>
              {orgId}
            </bdi>
            <CopyButton content={orgId} size="small" />
          </Flexbox>
        )}
        {data && (
          <>
            <NotificationBell data={data} orgId={orgId} search={search} />
            <UnitSwitcher />
            <ActionIcon
              icon={RefreshCwIcon}
              loading={loading}
              size="small"
              title={t('workspace.refresh')}
              onClick={refresh}
            />
          </>
        )}
      </Flexbox>
    </header>
  );
}

export function WorkspaceNav({
  data,
  orgId,
  search,
  section,
}: {
  data: Workspace;
  orgId: string;
  search: string;
  section: Section;
}) {
  const { t } = useTranslation('aico');
  const { unseenRequestCount } = useOrgSeen();
  const active = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const link = active.current;
    if (!link) return;
    const nav = link.closest('nav');
    if (!nav) return;
    const box = link.getBoundingClientRect();
    const viewport = nav.getBoundingClientRect();
    if (box.left < viewport.left || box.right > viewport.right)
      nav.scrollBy?.({ left: box.left - viewport.left - (viewport.width - box.width) / 2 });
  }, [section]);
  const access = destinations(data);
  const single =
    !data.manager && data.managedTeamIds.length === 1 ? data.managedTeamIds[0] : undefined;
  const keys = (Object.keys(access) as Section[]).filter((key) => access[key]);
  if (!isWorkspaceManager(data)) keys.reverse();
  return (
    <nav aria-label={t('org.title')} className={orgStyles.primaryNav}>
      <div className={orgStyles.tabGroup}>
        {keys.map((key) => (
          <Link
            aria-current={section === key ? 'page' : undefined}
            key={key}
            ref={section === key ? active : undefined}
            to={workspacePath(orgId, key, search, key === 'teams' ? single : undefined)}
          >
            {single && key === 'teams' ? t('workspace.myTeam') : t(titleKey(key, data.manager))}
            {key === 'finance' && unseenRequestCount > 0 && (
              <Badge count={unseenRequestCount} size="small" />
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export function ExchangeRate() {
  const { i18n } = useTranslation('aico');
  return (
    <Flexbox horizontal align="center" className={orgStyles.hint} gap={4} justify="end">
      <bdi dir="ltr">$1 = {(20).toLocaleString(i18n.language)}M</bdi>
      <PiTokenIcon size={13} />
    </Flexbox>
  );
}
