import { Flexbox, Icon, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import {
  BotIcon,
  ChartPieIcon,
  ContactIcon,
  GaugeIcon,
  SettingsIcon,
  SparklesIcon,
  UsersIcon,
  WalletIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { NavPanelPortal } from '@/features/NavPanel/NavPanelPortal';
import { useOrgDrawer } from '@/features/NavPanel/orgDrawer';
import SideBarHeaderLayout from '@/features/NavPanel/SideBarHeaderLayout';
import SideBarLayout from '@/features/NavPanel/SideBarLayout';
import { isMobileSurface } from '@/utils/mobileSurface';

import { destinations, type Section, workspacePath } from './policy';
import type { Workspace } from './types';

const styles = stylex.create({
  link: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    paddingInline: 12,
    minHeight: 44,
    color: cssVar.colorText,
    borderRadius: cssVar.borderRadius,
    backgroundColor: { 'default': null, ':hover': cssVar.colorFillTertiary },
  },
  active: { backgroundColor: cssVar.colorFillSecondary, fontWeight: 600 },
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

export const titleKey = (section: Section) => labels[section];

export const Sidebar = ({
  data,
  orgId,
  orgName,
  section,
  search,
}: {
  data?: Workspace;
  orgId: string;
  orgName?: string;
  search: string;
  section?: Section;
}) => {
  const { t } = useTranslation('aico');
  const access = data && destinations(data);
  const drawer = useOrgDrawer('org') || isMobileSurface();
  return (
    <NavPanelPortal navKey="org">
      <SideBarLayout
        body={
          <Flexbox gap={8} padding={12}>
            {orgName && (
              <Text strong style={{ overflowWrap: 'anywhere' }}>
                {orgName}
              </Text>
            )}
            <nav aria-label={t('org.title')}>
              {access ? (
                (Object.keys(access) as Section[])
                  .filter((key) => access[key])
                  .map((key) => (
                    <Link
                      key={key}
                      {...stylex.props(styles.link, section === key && styles.active)}
                      aria-current={section === key ? 'page' : undefined}
                      to={workspacePath(
                        orgId,
                        key,
                        search,
                        key === 'teams' && data && !data.manager && data.managedTeamIds.length === 1
                          ? data.managedTeamIds[0]
                          : undefined,
                      )}
                    >
                      <Icon icon={icons[key]} size={17} />
                      {t(labels[key])}
                    </Link>
                  ))
              ) : (
                <Link {...stylex.props(styles.link)} to="/org">
                  {t('org.title')}
                </Link>
              )}
            </nav>
          </Flexbox>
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
