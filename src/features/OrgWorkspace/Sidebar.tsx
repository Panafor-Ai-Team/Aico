import { Badge, CopyButton, Flexbox, Icon, Select, Tag, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import {
  BotIcon,
  Building2Icon,
  ChartPieIcon,
  ClipboardListIcon,
  ContactIcon,
  GaugeIcon,
  SettingsIcon,
  SparklesIcon,
  UsersIcon,
  WalletIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { NavPanelPortal } from '@/features/NavPanel/NavPanelPortal';
import { useOrgDrawer } from '@/features/NavPanel/orgDrawer';
import SideBarHeaderLayout from '@/features/NavPanel/SideBarHeaderLayout';
import SideBarLayout from '@/features/NavPanel/SideBarLayout';
import { isMobileSurface } from '@/utils/mobileSurface';

import { destinations, isWorkspaceManager, type Section, workspacePath } from './policy';
import { useOrgSeen } from './seen';
import type { Workspace } from './types';

const styles = stylex.create({
  body: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    height: '100%',
    minHeight: 0,
    padding: 12,
  },
  identity: {
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    paddingBottom: 12,
  },
  nav: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  link: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    paddingInline: 12,
    minHeight: 40,
    color: cssVar.colorTextSecondary,
    borderRadius: cssVar.borderRadius,
    textDecoration: 'none',
    backgroundColor: { 'default': null, ':hover': cssVar.colorFillTertiary },
  },
  active: {
    backgroundColor: cssVar.colorFillSecondary,
    color: cssVar.colorText,
    fontWeight: 600,
  },
  label: {
    flexGrow: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  footer: {
    borderTopColor: cssVar.colorBorderSecondary,
    borderTopStyle: 'solid',
    borderTopWidth: 1,
    marginTop: 'auto',
    paddingTop: 10,
  },
  meta: {
    color: cssVar.colorTextTertiary,
    fontSize: 11,
  },
  orgId: {
    color: cssVar.colorTextTertiary,
    fontFamily: cssVar.fontFamilyCode,
    fontSize: 11,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
});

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

const icons = {
  'overview': ChartPieIcon,
  'ai-manager': SparklesIcon,
  'teams': UsersIcon,
  'members': ContactIcon,
  'assistants': BotIcon,
  'finance': WalletIcon,
  'settings': SettingsIcon,
  'me': GaugeIcon,
};

export const titleKey = (section: Section, manager = true) =>
  section === 'finance' && !manager ? 'workspace.financeTeam' : labels[section];

const viewerRoleKey = (data: Workspace) => {
  if (data.role === 'owner') return 'workspace.owner';
  if (data.role === 'admin') return 'org.role.admin';
  if (data.managedTeamIds.length > 0) return 'workspace.role.teamAdmin';
  return 'org.role.member';
};

export const Sidebar = ({
  data,
  orgId,
  orgName,
  orgs = [],
  section,
  search,
}: {
  data?: Workspace;
  orgId: string;
  orgName?: string;
  orgs?: { id: string; name: string }[];
  search: string;
  section?: Section;
}) => {
  const { t, i18n } = useTranslation('aico');
  const navigate = useNavigate();
  const access = data && destinations(data);
  const drawer = useOrgDrawer('org') || isMobileSurface();
  const isManager = Boolean(data && isWorkspaceManager(data));
  const singleManagedTeam =
    data && !data.manager && data.managedTeamIds.length === 1
      ? data.teams.find((team) => team.id === data.managedTeamIds[0])
      : undefined;
  const { unseenRequestCount } = useOrgSeen();
  const visibleMembersCount = data
    ? data.members.filter(
        (row) => data.manager || (row.teamId && data.managedTeamIds.includes(row.teamId)),
      ).length
    : 0;

  return (
    <NavPanelPortal navKey="org">
      <SideBarLayout
        body={
          <div {...stylex.props(styles.body)}>
            {(orgName || orgs.length > 1) && (
              <Flexbox gap={6} {...stylex.props(styles.identity)}>
                {orgs.length > 1 ? (
                  <Select
                    aria-label={t('org.title')}
                    options={orgs.map((item) => ({ label: item.name, value: item.id }))}
                    value={orgId}
                    onChange={(next) => {
                      if (next && next !== orgId) navigate(`/org/${encodeURIComponent(next)}`);
                    }}
                  />
                ) : (
                  <Flexbox horizontal align="center" gap={8}>
                    <Icon icon={Building2Icon} size={16} />
                    <Text strong style={{ overflowWrap: 'anywhere' }}>
                      {orgName}
                    </Text>
                  </Flexbox>
                )}
                <Flexbox
                  horizontal
                  align="center"
                  gap={8}
                  justify="space-between"
                  style={{ minWidth: 0 }}
                >
                  {data && (
                    <Tag size="small" style={{ flexShrink: 0 }}>
                      {t(viewerRoleKey(data))}
                    </Tag>
                  )}
                  {orgId && (
                    <Flexbox
                      horizontal
                      align="center"
                      dir="ltr"
                      gap={2}
                      style={{ marginInlineStart: 'auto', minWidth: 0 }}
                    >
                      <span title={orgId} {...stylex.props(styles.orgId)}>
                        {orgId}
                      </span>
                      <CopyButton content={orgId} size="small" />
                    </Flexbox>
                  )}
                </Flexbox>
              </Flexbox>
            )}

            <nav aria-label={t('org.title')} {...stylex.props(styles.nav)}>
              {access && data ? (
                (Object.keys(access) as Section[])
                  .filter((key) => access[key])
                  .map((key) => {
                    const NavIcon =
                      key === 'finance' && !data.manager ? ClipboardListIcon : icons[key];
                    const label =
                      key === 'teams' && singleManagedTeam
                        ? `${t('workspace.myTeam')} (${singleManagedTeam.name})`
                        : t(titleKey(key, data.manager));
                    return (
                      <Link
                        key={key}
                        {...stylex.props(styles.link, section === key && styles.active)}
                        aria-current={section === key ? 'page' : undefined}
                        to={workspacePath(
                          orgId,
                          key,
                          search,
                          key === 'teams' && singleManagedTeam ? singleManagedTeam.id : undefined,
                        )}
                      >
                        <Icon icon={NavIcon} size={16} />
                        <span {...stylex.props(styles.label)}>{label}</span>
                        {key === 'finance' && unseenRequestCount > 0 && (
                          <Badge count={unseenRequestCount} size="small" />
                        )}
                        {key === 'members' && visibleMembersCount > 0 && (
                          <span {...stylex.props(styles.meta)}>
                            {visibleMembersCount.toLocaleString(i18n.language)}
                          </span>
                        )}
                      </Link>
                    );
                  })
              ) : (
                <Link {...stylex.props(styles.link)} to="/org">
                  {t('org.title')}
                </Link>
              )}
            </nav>

            <Flexbox gap={6} {...stylex.props(styles.footer)}>
              <Link {...stylex.props(styles.link)} to="/wallet">
                <Icon icon={WalletIcon} size={15} />
                <span {...stylex.props(styles.label)}>{t('wallet.title')}</span>
              </Link>
              {isManager && (
                <Flexbox horizontal align="center" gap={6} paddingInline={12}>
                  <span {...stylex.props(styles.meta)}>
                    <bdi dir="ltr">$1</bdi> ={' '}
                    <bdi dir="ltr">{(20).toLocaleString(i18n.language)}M π</bdi>
                  </span>
                </Flexbox>
              )}
            </Flexbox>
          </div>
        }
        header={
          <SideBarHeaderLayout
            backTo="/"
            breadcrumb={[{ href: '/org', title: t('org.title') }]}
            showTogglePanelButton={!drawer}
          />
        }
      />
    </NavPanelPortal>
  );
};
