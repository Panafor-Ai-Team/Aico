'use client';

import { Button, Flexbox, Text } from '@lobehub/ui';
import { lazy, type ReactNode, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { useAicoPanelContainerProps } from '@/features/AicoPanels';
import NavHeader from '@/features/NavHeader';
import MobileHeaderNav from '@/features/NavHeader/MobileHeaderNav';
import { useOrgDrawer } from '@/features/NavPanel/orgDrawer';
import { OrgAdminMembers } from '@/features/OrgAdmin';
import SettingContainer from '@/features/Setting/SettingContainer';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';
import { isMobileSurface } from '@/utils/mobileSurface';

import { Failure } from './Controls';
import MemberHome from './MemberHome';
import { MemberDetail, Members } from './Members';
import { Overview } from './Overview';
import { destinations, type Section, workspacePath } from './policy';
import { PersonalRequests } from './Requests';
import { Sidebar, titleKey } from './Sidebar';
import { Teams, TeamWorkspace } from './Teams';
import type { WorkspaceProps } from './types';

const Assistants = lazy(() => import('@/features/OrgAssistants'));
const AiManager = lazy(() =>
  import('@/features/OrgReporting').then((m) => ({ default: m.OrgAiManager })),
);
const Finance = lazy(() => import('./Finance').then((m) => ({ default: m.Finance })));
const Settings = lazy(() => import('./Settings').then((m) => ({ default: m.Settings })));

const loading = <SkeletonBar height={64} width={240} />;

const Screen = ({ section, ...props }: WorkspaceProps & { section: Section }) => {
  const { data, orgId } = props;
  const { search } = useLocation();
  const { teamId, memberId } = useParams();
  const { t } = useTranslation('aico');
  const access = destinations(data);
  const denied = (
    <Flexbox gap={12}>
      <Text role="alert">{t('workspace.denied')}</Text>
      <Link to="/org">{t('org.title')}</Link>
    </Flexbox>
  );
  if (section === 'members' && !memberId && !access.members)
    return <Navigate replace to={workspacePath(orgId, 'me', '')} />;
  if (!access[section]) return denied;
  const scope = new URLSearchParams(search).get('teamId') || undefined;
  const team = data.teams.find((row) => row.id === teamId);
  const member = data.members.find((row) => row.id === memberId);
  const allowed = (id: string) =>
    data.teams.some((item) => item.id === id) && (data.manager || data.managedTeamIds.includes(id));
  if (teamId && !allowed(teamId)) return denied;
  if (scope && !teamId && !memberId && !['me', 'settings'].includes(section) && !allowed(scope))
    return denied;
  if (memberId && (!member || (!data.manager && (!member.teamId || !allowed(member.teamId)))))
    return denied;
  switch (section) {
    case 'overview': {
      return <Overview {...props} teamId={scope} />;
    }
    case 'teams': {
      if (team) return <TeamWorkspace {...props} team={team} />;
      if (!data.manager && data.managedTeamIds.length === 1)
        return (
          <Navigate replace to={workspacePath(orgId, 'teams', search, data.managedTeamIds[0])} />
        );
      return <Teams {...props} />;
    }
    case 'members': {
      return member ? (
        <MemberDetail {...props} member={member} />
      ) : (
        <Members {...props} teamId={scope} />
      );
    }
    case 'assistants': {
      return <Assistants orgId={orgId} teamId={scope} />;
    }
    case 'ai-manager': {
      return <AiManager orgId={orgId} teamId={scope} zone={data.zone ?? undefined} />;
    }
    case 'finance': {
      return <Finance {...props} teamId={scope} />;
    }
    case 'settings': {
      return <Settings {...props} />;
    }
    case 'me': {
      return (
        <MemberHome onRefresh={props.refresh}>
          {(status) => <PersonalRequests {...props} status={status} />}
        </MemberHome>
      );
    }
  }
};

export const WorkspacePage = () => {
  const drawer = useOrgDrawer('org') && !isMobileSurface();
  const actor = useUserStore(userProfileSelectors.userId);
  const { orgId: requested } = useParams();
  const { pathname, search } = useLocation();
  const { t, ready } = useTranslation('aico');
  const container = useAicoPanelContainerProps(1040);
  const mine = useClientDataSWR(
    actor ? ['org-workspace-membership', actor, requested] : null,
    () => lambdaClient.organization.getMine.query(),
    {
      keepPreviousData: false,
      focusThrottleInterval: 0,
      shouldRetryOnError: false,
    },
  );
  const org = requested ? mine.data?.find((item) => item.id === requested) : mine.data?.[0];
  const orgId = org?.id ?? '';
  const workspace = useClientDataSWR(
    orgId && actor && org?.status === 'active' ? ['org-workspace', actor, orgId] : null,
    () => lambdaClient.organization.workspace.query({ orgId }),
    {
      keepPreviousData: false,
      refreshInterval: 30000,
      focusThrottleInterval: 0,
      shouldRetryOnError: false,
    },
  );
  const refresh = async () => {
    await workspace.mutate();
  };
  const data = workspace.data;
  const section = pathname.split('/')[3] as Section | undefined;
  const shell = (children: ReactNode, enabled = false, embedded = false) => (
    <Flexbox flex={1} height="100%" style={{ minWidth: 0, minHeight: 0 }}>
      <Sidebar
        data={(enabled && data) || undefined}
        orgId={orgId}
        orgName={org?.name}
        search={search}
        section={section}
      />
      <NavHeader
        showTogglePanelButton={!drawer}
        left={
          <>
            {drawer && <MobileHeaderNav />}
            <Text strong>{t(section && enabled ? titleKey(section) : 'org.title')}</Text>
          </>
        }
        right={
          enabled && section !== 'me' ? (
            <Button
              loading={workspace.isValidating}
              type="text"
              onClick={() => void refresh().catch(() => undefined)}
            >
              {t('workspace.refresh')}
            </Button>
          ) : undefined
        }
      />
      {embedded ? (
        children
      ) : (
        <SettingContainer key={pathname} {...container}>
          <Flexbox gap={20} style={{ overflowWrap: 'anywhere' }}>
            {children}
          </Flexbox>
        </SettingContainer>
      )}
    </Flexbox>
  );
  if (!ready) return loading;
  if (mine.error) return shell(<Failure retry={mine.mutate} />);
  if (!mine.data || mine.isLoading) return shell(loading);
  if (requested && !org)
    return shell(
      <Flexbox>
        <Text role="alert">{t('workspace.denied')}</Text>
        <Link to="/org">{t('org.title')}</Link>
      </Flexbox>,
    );
  if (workspace.error) return shell(<Failure retry={refresh} />);
  if (org?.status === 'active' && data === undefined) return shell(loading);
  if (!data || org?.status !== 'active') {
    if (section === 'me') return shell(<MemberHome />, false, true);
    if (section && section !== 'members') return <Navigate replace to="/org" />;
    return shell(<OrgAdminMembers key={requested} />);
  }
  if (!section)
    return (
      <Navigate
        replace
        to={workspacePath(orgId, destinations(data).overview ? 'overview' : 'me', search)}
      />
    );
  return shell(
    <Suspense fallback={loading}>
      <Screen
        data={data}
        orgId={orgId}
        orgName={org.name}
        refresh={refresh}
        section={section}
        key={[
          actor,
          orgId,
          data.generation,
          data.role,
          data.fundingEnabled,
          ...data.managedTeamIds,
          pathname,
        ].join('/')}
      />
    </Suspense>,
    true,
    section === 'me',
  );
};
