import {
  Block,
  Button,
  Empty,
  Flexbox,
  Icon,
  Input,
  List,
  Select,
  Table,
  Tag,
  Text,
} from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InboxIcon,
  SendHorizontalIcon,
  SparklesIcon,
  UsersIcon,
  WalletIcon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';
import { OrgReport } from '@/features/OrgReporting';
import { useIsMobile } from '@/hooks/useIsMobile';

import { BudgetBar, creditSummary, Directory, DualCredit, Panel } from './Controls';
import {
  compactPiNumber,
  companionUnit,
  destinations,
  formatCredit,
  invitePath,
  localDate,
  openRequest,
  teamFilterProps,
  workspacePath,
} from './policy';
import { orgStyles } from './styles';
import type { Member, WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';

export const Overview = ({ teamId, ...props }: WorkspaceProps & { teamId?: string }) => {
  const { data, orgId, orgName } = props;
  const { unit } = useOrgDisplayUnit();
  const altUnit = companionUnit(unit);
  const { t, i18n } = useTranslation('aico');
  const navigate = useNavigate();
  const mobile = useIsMobile();
  const isRtl = /^(fa|ar)(-|$)/i.test(i18n.language);
  const ChevronIcon = isRtl ? ChevronLeftIcon : ChevronRightIcon;
  const [params, setParams] = useSearchParams();
  const [aiPrompt, setAiPrompt] = useState('');
  const [memberQuery, setMemberQuery] = useState('');
  const storageKey = 'org-setup:' + orgId + ':' + data.id;
  const [setupDismissed, setSetupDismissed] = useState(() => {
    try {
      return Boolean(localStorage.getItem(storageKey));
    } catch {
      return false;
    }
  });

  const teams = data.teams.filter((team) => data.manager || data.managedTeamIds.includes(team.id));
  const scopedTeams = teams.filter((team) => !teamId || team.id === teamId);
  const scopedMembers = data.members.filter(
    (member) =>
      (!teamId || member.teamId === teamId) &&
      (data.manager || (member.teamId && data.managedTeamIds.includes(member.teamId))),
  );
  const teamNames = new Map(data.teams.map((team) => [team.id, team.name]));

  const allocatedMicro = scopedMembers.reduce((sum, row) => sum + row.amount, 0);
  const hasAllSpend = scopedMembers.every((row) => row.spent !== null);
  const usedMicro = hasAllSpend
    ? scopedMembers.reduce((sum, row) => sum + (row.spent ?? 0), 0)
    : null;
  const usedRatio = allocatedMicro > 0 && usedMicro !== null ? usedMicro / allocatedMicro : 0;

  const cappedTeams = scopedTeams.filter((team) => team.cap !== null);
  const teamCapRemaining =
    cappedTeams.length > 0
      ? cappedTeams.reduce((sum, team) => sum + Math.max(0, (team.cap ?? 0) - team.committed), 0)
      : null;

  const pending = data.requests.filter(
    (row) =>
      (data.manager || row.orgMemberId !== data.id) &&
      openRequest(row) &&
      (!teamId || teamId === row.teamId),
  );
  const nearCapMembers = scopedMembers.filter(
    (row) => row.amount > 0 && row.spent !== null && row.spent / row.amount >= 0.9,
  );
  const noBudgetMembers = scopedMembers.filter((row) => row.amount === 0);
  const fundedMembersCount = scopedMembers.filter((row) => row.amount > 0).length;
  const activeMembersCount = scopedMembers.filter((row) => (row.spent ?? 0) > 0).length;

  const link = (
    section: 'finance' | 'ai-manager' | 'teams' | 'members' | 'assistants',
    id?: string,
  ) => workspacePath(orgId, section, params.toString(), id);

  const openAi = (opts: { prompt?: string; tool?: string }) => {
    const base = link('ai-manager');
    const sep = base.includes('?') ? '&' : '?';
    if (opts.tool) {
      navigate(`${base}${sep}tool=${encodeURIComponent(opts.tool)}`);
      return;
    }
    const clean = opts.prompt?.trim() ?? '';
    navigate(clean ? `${base}${sep}q=${encodeURIComponent(clean)}` : base);
  };

  // Setup checklist reflects existing members, teams, and active assistants (including
  // seeded default assistants) and closes automatically once every step is complete.
  const setupSteps = [
    {
      done: data.members.length > 1,
      key: 'invite',
      label: t('org.invite.title'),
      to: invitePath(orgId, params.toString()),
    },
    {
      done: data.teams.length > 1,
      key: 'team',
      label: t('org.teamCreate'),
      to: link('teams'),
    },
    ...(data.assistantsEnabled
      ? [
          {
            done: Boolean(data.hasConfiguredAssistant),
            key: 'assistant',
            label: t('workspace.setup.assistants'),
            to: link('assistants'),
          },
        ]
      : []),
  ];
  const completedSteps = setupSteps.filter((step) => step.done).length;
  const allSetupDone = setupSteps.length > 0 && completedSteps === setupSteps.length;
  const showSetup = data.manager && !setupDismissed && !allSetupDone;

  const filteredLimits = scopedMembers.filter((row) => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return true;
    const teamLabel = (row.teamId && teamNames.get(row.teamId)) || '';
    return `${row.name} ${teamLabel}`.toLowerCase().includes(q);
  });

  const attentionItems: { count: number; icon: typeof InboxIcon; label: string; to: string }[] = [];
  if (pending.length > 0) {
    attentionItems.push({
      count: pending.length,
      icon: InboxIcon,
      label: t('workspace.pending', { count: pending.length }),
      to: link('finance'),
    });
  }
  if (nearCapMembers.length > 0) {
    attentionItems.push({
      count: nearCapMembers.length,
      icon: AlertTriangleIcon,
      label: t('workspace.attention.nearCap', { count: nearCapMembers.length }),
      to: link('members'),
    });
  }
  if (noBudgetMembers.length > 0) {
    attentionItems.push({
      count: noBudgetMembers.length,
      icon: WalletIcon,
      label: t('workspace.attention.noBudget', { count: noBudgetMembers.length }),
      to: link('members'),
    });
  }

  const aiQuickPrompts = [
    { label: t('workspace.askAi.q1'), tool: 'summary' },
    { label: t('workspace.askAi.q2'), tool: 'recommendations' },
    { label: t('workspace.askAi.q3'), tool: 'topics' },
  ];

  const renderCompanionCredit = (micro: number | string) => {
    if (altUnit === 'pi') {
      return (
        <span
          style={{ alignItems: 'center', display: 'inline-flex', gap: 5 }}
          title={formatCredit(micro, i18n.language, 'pi')}
        >
          <PiTokenIcon size={13} style={{ color: cssVar.colorWarning }} />
          <bdi dir="ltr">{compactPiNumber(micro, i18n.language)}</bdi>
        </span>
      );
    }
    return creditSummary(micro, i18n.language, altUnit, 13);
  };

  const kpiCards: {
    companion?: ReactNode;
    key: string;
    label: string;
    meta?: ReactNode;
    value: ReactNode;
  }[] = [
    data.manager && data.wallet !== null
      ? {
          companion: renderCompanionCredit(data.wallet),
          key: 'unallocated',
          label: t('org.stat.unallocated'),
          meta: t('org.walletTitle'),
          value: creditSummary(data.wallet, i18n.language, unit, 22),
        }
      : {
          companion:
            teamCapRemaining === null ? undefined : renderCompanionCredit(teamCapRemaining),
          key: 'capacity',
          label: t('workspace.capacity'),
          meta: t('workspace.teamsCount', { count: scopedTeams.length }),
          value:
            teamCapRemaining === null
              ? t('workspace.unlimited')
              : creditSummary(teamCapRemaining, i18n.language, unit, 22),
        },
    {
      companion: renderCompanionCredit(allocatedMicro),
      key: 'allocated',
      label: t('org.stat.allocated'),
      meta: t('workspace.kpi.fundedMembers', {
        count: fundedMembersCount.toLocaleString(i18n.language),
      }),
      value: creditSummary(allocatedMicro, i18n.language, unit, 22),
    },
    {
      companion: usedMicro === null ? undefined : renderCompanionCredit(usedMicro),
      key: 'used',
      label: t('org.stat.used'),
      meta:
        usedMicro !== null && allocatedMicro > 0
          ? t('workspace.kpi.ofCycleBudget', {
              percent: usedRatio.toLocaleString(i18n.language, { style: 'percent' }),
            })
          : undefined,
      value: usedMicro === null ? '—' : creditSummary(usedMicro, i18n.language, unit, 22),
    },
    {
      companion: hasAllSpend
        ? t('workspace.kpi.activeMembers', {
            count: activeMembersCount.toLocaleString(i18n.language),
          })
        : t('workspace.kpi.fundedMembers', {
            count: fundedMembersCount.toLocaleString(i18n.language),
          }),
      key: 'members',
      label: t('org.stat.members'),
      meta: (
        <>
          {t('workspace.teamsCount', { count: scopedTeams.length })} ·{' '}
          <Link to={link('members')}>{t('org.tabs.members')}</Link>
        </>
      ),
      value: scopedMembers.length.toLocaleString(i18n.language),
    },
  ];

  return (
    <>
      <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
        <Flexbox gap={2}>
          <span className={orgStyles.h1}>{orgName}</span>
          <span className={orgStyles.hint}>{t('workspace.overviewSubtitle')}</span>
        </Flexbox>
        {teams.length > 1 && (
          <div className={orgStyles.compactField}>
            <Select
              showSearch
              label={t('org.team')}
              {...teamFilterProps(teams, t('workspace.allTeams'), teamId)}
              onChange={(value) => {
                const next = new URLSearchParams(params);
                if (value) next.set('teamId', value);
                else next.delete('teamId');
                setParams(next);
              }}
            />
          </div>
        )}
      </Flexbox>

      <div className={orgStyles.kpiGrid}>
        {kpiCards.map((card) => (
          <div className={orgStyles.kpiCard} key={card.key}>
            <span className={orgStyles.kpiLabel}>{card.label}</span>
            <span className={orgStyles.kpiValue}>{card.value}</span>
            {card.companion && <span className={orgStyles.kpiCompanion}>{card.companion}</span>}
            {card.meta && <span className={orgStyles.kpiMeta}>{card.meta}</span>}
          </div>
        ))}
      </div>

      {showSetup && (
        <Surface
          title={<span className={orgStyles.h2}>{t('workspace.setup')}</span>}
          description={
            <span className={orgStyles.hint}>
              {t('workspace.setup.progress', {
                done: completedSteps.toLocaleString(i18n.language),
                total: setupSteps.length.toLocaleString(i18n.language),
              })}
            </span>
          }
          extra={
            <Button
              size="small"
              variant="ghost"
              onClick={() => {
                setSetupDismissed(true);
                try {
                  localStorage.setItem(storageKey, '1');
                } catch {
                  /* Storage can be unavailable in private mode. */
                }
              }}
            >
              {t('workspace.dismiss')}
            </Button>
          }
        >
          <List
            items={setupSteps.map((step, index) => ({
              avatar: step.done ? (
                <Icon color={cssVar.colorSuccess} icon={CheckCircle2Icon} size={22} />
              ) : (
                <span className={orgStyles.stepBadge}>
                  {(index + 1).toLocaleString(i18n.language)}
                </span>
              ),
              extra: step.done ? undefined : <Icon icon={ChevronIcon} size={15} />,
              href: step.to,
              key: step.key,
              label: step.label,
              style: step.done ? { opacity: 0.72 } : undefined,
            }))}
          />
        </Surface>
      )}

      {destinations(data)['ai-manager'] && (
        <Block gap={12} padding={16} variant="outlined">
          <Flexbox horizontal align="baseline" gap={12} wrap="wrap">
            <span className={orgStyles.h2}>{t('workspace.askAiTitle')}</span>
            <span className={orgStyles.hint}>{t('workspace.askAiHint')}</span>
          </Flexbox>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              openAi({ prompt: aiPrompt });
            }}
          >
            <Flexbox horizontal gap={8} wrap="wrap">
              <Flexbox flex={1} style={{ minWidth: 200 }}>
                <Input
                  aria-label={t('workspace.askAiTitle')}
                  placeholder={t('workspace.askAiPlaceholder')}
                  prefix={<Icon icon={SparklesIcon} size={16} />}
                  value={aiPrompt}
                  onChange={(event) => setAiPrompt(event.target.value)}
                />
              </Flexbox>
              <Button
                htmlType="submit"
                icon={<Icon className={orgStyles.rtlIcon} icon={SendHorizontalIcon} size={15} />}
                type="primary"
              >
                {t('workspace.ai')}
              </Button>
            </Flexbox>
          </form>
          <Flexbox horizontal gap={8} wrap="wrap">
            {aiQuickPrompts.map((item) => (
              <Button key={item.tool} size="small" onClick={() => openAi({ tool: item.tool })}>
                {item.label}
              </Button>
            ))}
          </Flexbox>
        </Block>
      )}

      <Surface title={<span className={orgStyles.h2}>{t('workspace.attention.title')}</span>}>
        {attentionItems.length > 0 ? (
          <List
            items={attentionItems.map((item) => ({
              extra: <Icon icon={ChevronIcon} size={15} />,
              href: item.to,
              icon: item.icon,
              key: item.label,
              label: item.label,
            }))}
          />
        ) : (
          <Empty icon={CheckCircle2Icon} title={t('workspace.attention.allClear')} />
        )}
      </Surface>

      {data.reportingEnabled && (
        <OrgReport orgId={orgId} teamId={teamId} unit={unit} zone={data.zone ?? undefined} />
      )}

      <Panel
        bleed
        description={t('workspace.limitsTableHint')}
        title={t('workspace.limitsTableTitle')}
        extra={
          <Flexbox horizontal align="center" gap={8} wrap="wrap">
            <Input
              aria-label={t('workspace.search')}
              placeholder={t('workspace.search')}
              style={{ width: 200 }}
              value={memberQuery}
              onChange={(event) => setMemberQuery(event.target.value)}
            />
            <Link to={link('members')}>
              <Button icon={<Icon icon={UsersIcon} size={14} />} size="small">
                {t('org.tabs.members')}
              </Button>
            </Link>
          </Flexbox>
        }
      >
        {mobile ? (
          <Flexbox gap={12} padding={16}>
            <Directory
              empty={t('workspace.emptyMembers')}
              rows={filteredLimits}
              render={(member: Member) => (
                <Flexbox gap={6}>
                  <Flexbox horizontal align="center" justify="space-between">
                    <Link to={link('members', member.id)}>{member.name}</Link>
                    <Tag size="small">
                      {(member.teamId && teamNames.get(member.teamId)) || t('org.unspecifiedTeam')}
                    </Tag>
                  </Flexbox>
                  <BudgetBar limit={member.amount} unit={unit} used={member.spent} />
                </Flexbox>
              )}
            />
          </Flexbox>
        ) : (
          <Table<Member>
            className={orgStyles.table}
            dataSource={filteredLimits}
            pagination={{ hideOnSinglePage: true, pageSize: 8, showSizeChanger: false }}
            rowKey="id"
            scroll={{ x: 760 }}
            size="small"
            columns={[
              {
                key: 'member',
                title: t('org.member'),
                sorter: (a, b) => a.name.localeCompare(b.name),
                render: (_, member) => <Link to={link('members', member.id)}>{member.name}</Link>,
              },
              {
                key: 'team',
                title: t('org.team'),
                render: (_, member) => (
                  <Text type="secondary">
                    {(member.teamId && teamNames.get(member.teamId)) || t('org.unspecifiedTeam')}
                  </Text>
                ),
              },
              {
                key: 'limit',
                title: t('org.columns.limit'),
                sorter: (a, b) => a.amount - b.amount,
                render: (_, member) => <DualCredit micro={member.amount} unit={unit} />,
              },
              {
                key: 'used',
                title: t('org.columns.used'),
                sorter: (a, b) => (a.spent ?? 0) - (b.spent ?? 0),
                render: (_, member) =>
                  member.spent === null ? (
                    <Text type="secondary">—</Text>
                  ) : (
                    <DualCredit micro={member.spent} unit={unit} />
                  ),
              },
              {
                key: 'remaining',
                title: t('workspace.remaining'),
                sorter: (a, b) =>
                  Math.max(0, a.amount - (a.spent ?? 0)) - Math.max(0, b.amount - (b.spent ?? 0)),
                render: (_, member) =>
                  member.spent === null ? (
                    <Text type="secondary">—</Text>
                  ) : (
                    <DualCredit micro={Math.max(0, member.amount - member.spent)} unit={unit} />
                  ),
              },
              {
                key: 'renewal',
                title: t('workspace.renewal'),
                render: (_, member) => (
                  <Text fontSize={12} type="secondary">
                    {member.renewal ? localDate(member.renewal, i18n.language) : '—'}
                  </Text>
                ),
              },
            ]}
          />
        )}
      </Panel>

      <Panel title={t('workspace.capacity')}>
        <Directory
          empty={t('org.teamsHint')}
          rows={scopedTeams}
          render={(team) => (
            <Flexbox horizontal gap={8} justify="space-between" wrap="wrap">
              <Link to={link('teams', team.id)}>{team.name}</Link>
              <Text>
                {team.cap === null
                  ? t('workspace.unlimited')
                  : creditSummary(team.cap - team.committed, i18n.language, unit)}
              </Text>
            </Flexbox>
          )}
        />
      </Panel>
    </>
  );
};
