'use client';

import { Flexbox, Text } from '@lobehub/ui';
import { lazy, type ReactNode, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { useOrganizationMemberships } from '@/features/AicoBilling/useBillingSourceUnit';
import HomeSidebarContent from '@/features/HomeSidebar/Content';
import { NavPanelPortal } from '@/features/NavPanel/NavPanelPortal';
import { useOrgDrawer } from '@/features/NavPanel/orgDrawer';
import { OrgAdminMembers } from '@/features/OrgAdmin';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';
import { isMobileSurface } from '@/utils/mobileSurface';

import { Failure } from './Controls';
import MemberHome from './MemberHome';
import { MemberDetail, Members } from './Members';
import { Overview } from './Overview';
import {
  creditUnit,
  destinations,
  isWorkspaceManager,
  type Section,
  workspacePath,
} from './policy';
import { PersonalRequests } from './Requests';
import { OrgSeenProvider } from './seen';
import { orgStyles } from './styles';
import { Teams, TeamWorkspace } from './Teams';
import type { WorkspaceProps } from './types';
import { OrgUnitProvider, useOrgDisplayUnit } from './unit';
import { ExchangeRate, WorkspaceHeader, WorkspaceNav } from './WorkspaceHeader';
import { WorkspaceReport } from './WorkspaceReport';

const Assistants = lazy(() => import('@/features/OrgAssistants'));
const AiManager = lazy(() =>
  import('@/features/OrgReporting').then((m) => ({ default: m.OrgAiManager })),
);
const Finance = lazy(() => import('./Finance').then((m) => ({ default: m.Finance })));
const Settings = lazy(() => import('./Settings').then((m) => ({ default: m.Settings })));

const loading = <SkeletonBar height={64} width={240} />;

const Screen = ({ section, ...props }: WorkspaceProps & { section: Section }) => {
  const { data, orgId } = props;
  const { unit } = useOrgDisplayUnit();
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
      return (
        <AiManager
          orgId={orgId}
          orgWide={data.manager}
          teamId={scope}
          teams={data.teams.filter((row) => data.manager || data.managedTeamIds.includes(row.id))}
          unit={unit}
          workspace={props}
          zone={data.zone ?? undefined}
        />
      );
    }
    case 'finance': {
      return <Finance {...props} teamId={scope} />;
    }
    case 'settings': {
      return <Settings {...props} />;
    }
    case 'me': {
      // Plain members never see USD; managers use their selected display unit.
      return (
        <MemberHome unit={isWorkspaceManager(data) ? unit : 'pi'} onRefresh={props.refresh}>
          {(status) => <PersonalRequests {...props} status={status} />}
        </MemberHome>
      );
    }
  }
};

export const WorkspacePage = () => {
  const drawer = useOrgDrawer('org') || isMobileSurface();
  const actor = useUserStore(userProfileSelectors.userId);
  const { orgId: requested } = useParams();
  const { pathname, search } = useLocation();
  const { t, ready } = useTranslation('aico');
  const mine = useOrganizationMemberships(true);
  const activeOrgs = mine.data?.filter((item) => item.status === 'active') ?? [];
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
  const canToggleUnit = Boolean(data && isWorkspaceManager(data));
  const unitStorageKey = `org-display-unit:${orgId}:${data?.id ?? actor ?? 'anon'}`;
  const seenStorageScope = `${orgId}:${data?.id ?? actor ?? 'anon'}`;

  const shell = (children: ReactNode, enabled = false) => {
    const current = enabled ? (data ?? undefined) : undefined;
    const manager = current && isWorkspaceManager(current) && section && section !== 'me';
    const body = (
      <>
        {current && section && (
          <WorkspaceNav data={current} orgId={orgId} search={search} section={section} />
        )}
        {children}
        {manager && <ExchangeRate />}
      </>
    );
    return (
      <OrgUnitProvider
        canToggle={enabled && canToggleUnit}
        key={unitStorageKey}
        storageKey={unitStorageKey}
      >
        <OrgSeenProvider
          data={(enabled && data) || undefined}
          key={seenStorageScope}
          storageScope={seenStorageScope}
        >
          {drawer && (
            <NavPanelPortal navKey="org">
              <HomeSidebarContent />
            </NavPanelPortal>
          )}
          <div className={orgStyles.page} key={pathname}>
            <div
              className={orgStyles.column}
              data-wide={section === 'overview' || section === 'members'}
            >
              <WorkspaceHeader
                data={current}
                drawer={drawer}
                loading={workspace.isValidating}
                orgId={orgId}
                orgName={org?.name}
                orgs={activeOrgs.map((item) => ({ id: item.id, name: item.name }))}
                refresh={() => void refresh().catch(() => undefined)}
                search={search}
              />
              {manager && current && section ? (
                <WorkspaceReport
                  data={current}
                  orgId={orgId}
                  section={section}
                  key={JSON.stringify([
                    actor,
                    orgId,
                    current.id,
                    current.generation,
                    current.role,
                    current.managedTeamIds,
                  ])}
                >
                  {body}
                </WorkspaceReport>
              ) : (
                body
              )}
            </div>
          </div>
        </OrgSeenProvider>
      </OrgUnitProvider>
    );
  };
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
    if (section === 'me') return shell(<MemberHome unit={creditUnit(org?.myRole)} />);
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
          data.id,
          data.generation,
          data.role,
          data.fundingEnabled,
          ...data.managedTeamIds,
          pathname,
        ].join('/')}
      />
    </Suspense>,
    true,
  );
};
