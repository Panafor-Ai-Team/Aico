'use client';

import { walletTokensFromMicroUsd } from '@lobechat/business-const';
import { BarChart, BarList } from '@lobehub/charts';
import {
  Block,
  Button,
  confirmModal,
  createStaticStyles,
  DayjsDateRangePicker,
  Flexbox,
  Input,
  Select,
  Table,
  Tabs,
  Tag,
  Text,
  toast,
} from '@lobehub/ui';
import { Form, useForm, useWatch } from '@lobehub/ui/form';
import dayjs from 'dayjs';
import { Building2Icon, DollarSignIcon, UsersIcon, WalletIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import StatisticCard from '@/components/StatisticCard';
import { FxTopupFields, type FxTopupFormValues } from '@/features/AicoBilling/FxTopupFields';
import {
  formatPiAmount,
  formatPiTokens,
  piTokensToBilledUsdString,
} from '@/features/AicoBilling/piToken';
import { PiAmount, PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';
import { AICO_TABLE_SCROLL, aicoPanelStyles } from '@/features/AicoPanels';
import { createBudgetSweepModal } from '@/features/OrgAdmin/BudgetSweepModal';
import { presentInviteLink } from '@/features/OrgAdmin/InviteLinkModal';
import { MemberBudgetField, type MemberBudgetValues } from '@/features/OrgAdmin/MemberBudgetField';
import { resolveOrgLandingView } from '@/features/OrgAdmin/resolveOrgLandingView';
import { TeamModelsForm } from '@/features/OrgAdmin/TeamModelsForm';
import { buildPhoneVerifyRedirectUrl, isValidIranianPhoneNumber } from '@/libs/better-auth/phone';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

const styles = createStaticStyles(({ css, cssVar }) => ({
  dangerCard: css`
    padding: 16px;
    border: 1px solid ${cssVar.colorErrorBorder};
    border-radius: ${cssVar.borderRadiusLG};
    background: ${cssVar.colorErrorBg};
  `,
  suspendedBanner: css`
    padding-block: 12px;
    padding-inline: 14px;
    border: 1px solid ${cssVar.colorWarningBorder};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorWarningBg};
  `,
}));

type InviteForm = {
  identifierType: 'email' | 'phone';
  identifierValue: string;
  role: 'admin' | 'member';
};

const pi = (micro: number | string) => formatPiTokens(walletTokensFromMicroUsd(micro));

const nextUtcBoundaryLocal = (period: 'daily' | 'weekly' | 'monthly' | undefined): string => {
  if (!period) return '—';
  const utcNow = new Date();
  const next = new Date(
    Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), utcNow.getUTCDate() + 1, 0, 0, 0),
  );
  if (period === 'weekly') {
    const day = utcNow.getUTCDay(); // 0 Sun … 6 Sat
    const daysUntilMon = day === 0 ? 1 : 8 - day;
    next.setUTCFullYear(
      utcNow.getUTCFullYear(),
      utcNow.getUTCMonth(),
      utcNow.getUTCDate() + daysUntilMon,
    );
    next.setUTCHours(0, 0, 0, 0);
  } else if (period === 'monthly') {
    next.setUTCFullYear(utcNow.getUTCFullYear(), utcNow.getUTCMonth() + 1, 1);
    next.setUTCHours(0, 0, 0, 0);
  }
  return dayjs(next).format('YYYY-MM-DD HH:mm');
};

const periodLabelKey = (period: string | null | undefined) => {
  if (period === 'daily' || period === 'weekly' || period === 'monthly' || period === 'total') {
    return `org.period.${period}` as const;
  }
  return 'org.period.total' as const;
};

export const renewalStatusLabelKey = (status: string | null | undefined) => {
  switch (status) {
    case 'active':
    case 'renewal_pending':
    case 'renewal_failed':
    case 'disabled':
    case 'settled': {
      return `org.renewalStatus.${status}` as const;
    }
    default: {
      return null;
    }
  }
};

/** Default inclusive UTC window: last 30 calendar days including today. */
const defaultRange = (): [string, string] => {
  const to = dayjs().format('YYYY-MM-DD');
  const from = dayjs().subtract(29, 'day').format('YYYY-MM-DD');
  return [from, to];
};

export const OrgAdminMembers = () => {
  const { t } = useTranslation('aico');
  const navigate = useNavigate();
  const { orgId: orgIdParam } = useParams<{ orgId?: string }>();
  const [selectedOrgId, setSelectedOrgId] = useState(orgIdParam || '');
  const [tab, setTab] = useState('overview');
  const [[rangeFrom, rangeTo], setRange] = useState(defaultRange);
  const [chartMemberId, setChartMemberId] = useState<string>('all');
  const phoneVerified = useUserStore((s) =>
    Boolean(userProfileSelectors.userProfile(s)?.phoneNumberVerified),
  );
  /** One FIN-003 key per in-flight allocate attempt (stable across retries / double-submit). */
  const allocIdempotencyKeyRef = useRef<string | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [inviting, setInviting] = useState(false);
  const [busy, setBusy] = useState(false);

  const {
    data: mine,
    isLoading: loadingMine,
    mutate: mutateMine,
  } = useClientDataSWR('aico-org-mine', () => lambdaClient.organization.getMine.query());

  const manageable = (mine || []).filter((o) => o.myRole === 'owner' || o.myRole === 'admin');
  const currentOrg = manageable.find((o) => o.id === selectedOrgId);
  const isOwner = currentOrg?.myRole === 'owner';
  const isSuspended = currentOrg?.status === 'suspended';
  const readOnly = isSuspended;
  // Invitees join as `member` and manage nothing — they still get a member
  // view of their org instead of the creation form (see resolveOrgLandingView).
  const view = resolveOrgLandingView(mine, selectedOrgId);
  const memberOrg = view === 'member' ? mine?.find((o) => o.id === selectedOrgId) : undefined;

  useEffect(() => {
    if (!selectedOrgId && manageable[0]?.id) {
      setSelectedOrgId(manageable[0].id);
      navigate(`/org/${manageable[0].id}/members`, { replace: true });
    } else if (!selectedOrgId && mine?.[0]?.id) {
      // Member of an org but manager of none (e.g. right after accepting an
      // invite): land on the joined org instead of the creation form.
      setSelectedOrgId(mine[0].id);
      navigate(`/org/${mine[0].id}/members`, { replace: true });
    }
  }, [manageable, mine, navigate, selectedOrgId]);

  const {
    data: roster,
    isLoading: loadingRoster,
    mutate,
  } = useClientDataSWR(currentOrg ? ['aico-org-members', selectedOrgId] : null, () =>
    lambdaClient.organization.listMembers.query({ orgId: selectedOrgId }),
  );

  const { data: wallet, mutate: mutateWallet } = useClientDataSWR(
    currentOrg ? ['aico-org-wallet', selectedOrgId] : null,
    () => lambdaClient.organization.getOrgWallet.query({ orgId: selectedOrgId }),
  );

  const { data: teams, mutate: mutateTeams } = useClientDataSWR(
    currentOrg ? ['aico-org-teams', selectedOrgId] : null,
    () => lambdaClient.organization.listTeams.query({ orgId: selectedOrgId }),
  );

  const { data: dashboard, mutate: mutateDashboard } = useClientDataSWR(
    currentOrg ? ['aico-org-dashboard', selectedOrgId] : null,
    () => lambdaClient.organization.getDashboard.query({ orgId: selectedOrgId }),
  );

  const { data: fx } = useClientDataSWR(currentOrg ? 'aico-fx' : null, () =>
    lambdaClient.aicoBilling.getFxRate.query(),
  );

  const { data: usageChart, mutate: mutateUsageChart } = useClientDataSWR(
    currentOrg ? ['aico-org-usage-chart', selectedOrgId, rangeFrom, rangeTo, chartMemberId] : null,
    () =>
      chartMemberId === 'all'
        ? lambdaClient.organization.getOrgUsageChart.query({
            from: rangeFrom,
            orgId: selectedOrgId,
            to: rangeTo,
          })
        : lambdaClient.organization.getMemberUsageChart.query({
            from: rangeFrom,
            orgId: selectedOrgId,
            orgMemberId: chartMemberId,
            to: rangeTo,
          }),
  );

  const { data: txHistory, mutate: mutateTxHistory } = useClientDataSWR(
    currentOrg && tab === 'wallet'
      ? ['aico-org-tx-history', selectedOrgId, rangeFrom, rangeTo]
      : null,
    () =>
      lambdaClient.organization.getTransactionHistory.query({
        from: rangeFrom,
        orgId: selectedOrgId,
        to: rangeTo,
      }),
  );

  const refreshAll = async () => {
    await Promise.all([
      mutate(),
      mutateWallet(),
      mutateTeams(),
      mutateDashboard(),
      mutateUsageChart(),
      mutateTxHistory(),
    ]);
  };

  const spendCategory = t('org.usageSpend');
  const chartData = useMemo(
    () =>
      (usageChart || []).map((point) => ({
        date: point.date,
        [spendCategory]: Number(walletTokensFromMicroUsd(point.costMicroUsd)),
      })),
    [spendCategory, usageChart],
  );
  const hasChartSpend = useMemo(
    () => (usageChart || []).some((point) => Number(point.costMicroUsd) > 0),
    [usageChart],
  );

  const usageBars = useMemo(
    () =>
      (dashboard?.members || [])
        .filter((m) => Number(m.periodAmountUsd) > 0 || Number(m.settledUsageUsd) > 0)
        .map((m) => ({
          name: m.publicCode || m.userId.slice(0, 10),
          value: Number(walletTokensFromMicroUsd(m.settledUsageMicroUsd)),
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 12),
    [dashboard?.members],
  );

  const rangePicker = (
    <Flexbox horizontal align="center" gap={12} wrap="wrap">
      <Text type="secondary">{t('org.usageRange')}</Text>
      <DayjsDateRangePicker
        allowClear={false}
        value={[dayjs(rangeFrom), dayjs(rangeTo)]}
        onChange={(values) => {
          if (!values?.[0] || !values[1]) return;
          setRange([values[0].format('YYYY-MM-DD'), values[1].format('YYYY-MM-DD')]);
        }}
      />
    </Flexbox>
  );

  const handleInvite = async (values: InviteForm) => {
    if (!selectedOrgId || readOnly) return;
    if (values.identifierType === 'phone' && !isValidIranianPhoneNumber(values.identifierValue)) {
      toast.error(t('org.invite.invalidPhone'));
      return;
    }
    setInviting(true);
    try {
      const result = await lambdaClient.organization.inviteMember.mutate({
        identifierType: values.identifierType,
        identifierValue: values.identifierValue,
        orgId: selectedOrgId,
        role: values.role,
      });
      // Modal is primary feedback (one-shot inviteUrl); listMembers never re-exposes the token.
      presentInviteLink(result.inviteUrl);
      form.resetField('identifierValue');
      await mutate();
    } catch (error) {
      toastAicoError(error, t, 'org.invite.failed');
    } finally {
      setInviting(false);
    }
  };

  const form = useForm<InviteForm>({
    initialValues: { identifierType: 'email', identifierValue: '', role: 'member' },
    onSubmit: (v) => {
      void handleInvite(v);
    },
  });
  const inviteType = useWatch(form, 'identifierType') ?? 'email';

  const teamForm = useForm<{ name: string }>({
    initialValues: { name: '' },
    onSubmit: async (values) => {
      if (!selectedOrgId || readOnly) return;
      setBusy(true);
      try {
        await lambdaClient.organization.createTeam.mutate({
          name: values.name,
          orgId: selectedOrgId,
        });
        teamForm.reset();
        await mutateTeams();
      } catch (err) {
        toastAicoError(err, t, 'org.teamFailed');
      } finally {
        setBusy(false);
      }
    },
  });

  const topupForm = useForm<FxTopupFormValues>();

  const allocForm = useForm<MemberBudgetValues>({
    onSubmit: async (values) => {
      if (!selectedOrgId || readOnly || !values.orgMemberId || !values.period) {
        return;
      }
      const amountUsd = piTokensToBilledUsdString(Number(values.amountPi));
      if (!amountUsd) {
        toast.warning(t('org.tokenAmountStep'));
        return;
      }
      if (!allocIdempotencyKeyRef.current) {
        allocIdempotencyKeyRef.current =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }
      setBusy(true);
      try {
        const allocated = await lambdaClient.organization.allocateMemberCredit.mutate({
          amountUsd,
          idempotencyKey: allocIdempotencyKeyRef.current,
          orgId: selectedOrgId,
          orgMemberId: values.orgMemberId,
          period: values.period,
        });
        if (allocated.keyProvisioned === false) {
          toast.warning(
            t(
              allocated.keyProvisionError === 'PROVIDER_CAPACITY'
                ? 'org.allocateKeyCapacity'
                : 'org.allocateKeyFailed',
            ),
          );
        } else {
          toast.success(t('org.allocateSuccess'));
        }
        allocIdempotencyKeyRef.current = null;
        allocForm.resetField('amountPi');
        allocForm.resetField('period');
        await refreshAll();
      } catch (err) {
        toastAicoError(err, t, 'org.allocateFailed');
      } finally {
        setBusy(false);
      }
    },
  });
  const allocMemberId = useWatch(allocForm, 'orgMemberId');
  const allocPeriod = useWatch(allocForm, 'period');

  const upgradeForm = useForm<{ name: string }>({
    initialValues: { name: '' },
    onSubmit: async (values) => {
      setBusy(true);
      try {
        const org = await lambdaClient.organization.convertToManagement.mutate(values);
        toast.success(t('org.upgradeSuccess', { code: org.publicCode }));
        await mutateMine();
        setSelectedOrgId(org.id);
        navigate(`/org/${org.id}/members`);
      } catch (err) {
        toastAicoError(err, t, 'org.upgradeFailed', {
          phoneVerifyCallbackUrl: '/org',
        });
      } finally {
        setBusy(false);
      }
    },
  });

  const handleDeleteOrganization = async () => {
    if (!selectedOrgId) return;
    setBusy(true);
    try {
      await lambdaClient.organization.deleteOrganization.mutate({
        confirmName: deleteConfirmName,
        orgId: selectedOrgId,
      });
      toast.success(t('org.danger.deleted'));
      setDeleteConfirmName('');
      await mutateMine();
      navigate('/org', { replace: true });
    } catch (error) {
      toastAicoError(error, t, 'org.danger.failed');
    } finally {
      setBusy(false);
    }
  };

  if (loadingMine) return <Text type="secondary">{t('org.loading')}</Text>;

  // Member of the selected org but manager of none: the admin console below
  // is manager-only (all its queries 403), so show membership instead of the
  // creation form — the single-org invariant forbids creating a second org.
  if (view === 'member' && memberOrg) {
    return (
      <Flexbox className={aicoPanelStyles.page} gap={16}>
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={4}>
            <Text strong style={{ fontSize: 18 }}>
              {t('invite.accepted')}
            </Text>
            <Text type="secondary">
              {memberOrg.name} · {t('org.role.member')}
            </Text>
          </Flexbox>
        </Block>
      </Flexbox>
    );
  }

  if (view === 'create') {
    return (
      <Flexbox className={aicoPanelStyles.page} gap={16}>
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={12}>
            <Flexbox gap={4}>
              <Text strong style={{ fontSize: 18 }}>
                {t('org.emptyTitle')}
              </Text>
              <Text type="secondary">{t('org.upgradeDesc')}</Text>
            </Flexbox>
            <Form form={upgradeForm} layout="vertical" variant="plain">
              <Form.Field required label={t('org.companyName')} name="name">
                <Input placeholder={t('org.companyNamePlaceholder')} />
              </Form.Field>
              {phoneVerified ? (
                <Button htmlType="submit" loading={busy} type="primary">
                  {t('org.upgradeSubmit')}
                </Button>
              ) : (
                <Flexbox gap={8}>
                  <Text fontSize={12} type="secondary">
                    {t('org.upgradePhoneHint')}
                  </Text>
                  <Button
                    type="primary"
                    onClick={() => {
                      window.location.assign(buildPhoneVerifyRedirectUrl('/org'));
                    }}
                  >
                    {t('org.verifyPhone')}
                  </Button>
                </Flexbox>
              )}
            </Form>
          </Flexbox>
        </Block>
      </Flexbox>
    );
  }

  return (
    <Flexbox className={aicoPanelStyles.page} gap={20}>
      <Flexbox gap={8}>
        <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
          <Flexbox gap={4}>
            <Text strong as="h1" style={{ fontSize: 22, margin: 0 }}>
              {t('org.title')}
            </Text>
            <Text type="secondary">{t('org.subtitle')}</Text>
          </Flexbox>
          <Flexbox horizontal align="center" gap={8}>
            <Select
              style={{ minWidth: 240 }}
              value={selectedOrgId || undefined}
              options={manageable.map((o) => ({
                label: `${o.name}${o.publicCode ? ` · ${o.publicCode}` : ''}`,
                value: o.id,
              }))}
              onChange={(value) => {
                setSelectedOrgId(value);
                setDeleteConfirmName('');
                navigate(`/org/${value}/members`);
              }}
            />
            {isSuspended ? <Tag color="warning">{t('org.suspendedTag')}</Tag> : null}
            {dashboard?.publicCode || currentOrg?.publicCode ? (
              <Tag>{dashboard?.publicCode || currentOrg?.publicCode}</Tag>
            ) : null}
          </Flexbox>
        </Flexbox>
      </Flexbox>

      {isSuspended ? (
        <div className={styles.suspendedBanner}>
          <Text strong>{t('org.suspendedBanner')}</Text>
        </div>
      ) : null}

      <div className={aicoPanelStyles.grid}>
        <StatisticCard
          title={t('org.stat.unallocated')}
          statistic={{
            prefix: <WalletIcon size={16} />,
            suffix: <PiTokenIcon size={20} />,
            value: formatPiAmount(walletTokensFromMicroUsd(dashboard?.unallocatedMicroUsd)),
          }}
        />
        <StatisticCard
          title={t('org.stat.allocated')}
          statistic={{
            prefix: <DollarSignIcon size={16} />,
            suffix: <PiTokenIcon size={20} />,
            value: formatPiAmount(walletTokensFromMicroUsd(dashboard?.allocatedMicroUsd)),
          }}
        />
        <StatisticCard
          title={t('org.stat.used')}
          statistic={{
            suffix: <PiTokenIcon size={20} />,
            value: formatPiAmount(walletTokensFromMicroUsd(dashboard?.settledUsageMicroUsd)),
          }}
        />
        <StatisticCard
          statistic={{ prefix: <UsersIcon size={16} />, value: dashboard?.memberCount ?? 0 }}
          title={t('org.stat.members')}
        />
      </div>

      <div className={aicoPanelStyles.tabs}>
        <Tabs
          activeKey={tab}
          items={[
            { key: 'overview', label: t('org.tabs.overview') },
            { key: 'members', label: t('org.tabs.members') },
            { key: 'teams', label: t('org.tabs.teams') },
            { key: 'wallet', label: t('org.tabs.wallet') },
            ...(isOwner ? [{ key: 'settings', label: t('org.tabs.settings') }] : []),
          ]}
          onChange={setTab}
        />
      </div>

      {tab === 'overview' && (
        <Flexbox gap={16}>
          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('org.usageChart')}</Text>
              <Text type="secondary">{t('org.usageChartHint')}</Text>
              {rangePicker}
              <Flexbox horizontal align="center" gap={12} wrap="wrap">
                <Text type="secondary">{t('org.usageMemberFilter')}</Text>
                <Select
                  style={{ minWidth: 220 }}
                  value={chartMemberId}
                  options={[
                    { label: t('org.usageMemberAll'), value: 'all' },
                    ...(dashboard?.members || []).map((m) => ({
                      label: m.email || m.username || m.publicCode || m.userId.slice(0, 12),
                      value: m.memberId,
                    })),
                  ]}
                  onChange={setChartMemberId}
                />
              </Flexbox>
              {hasChartSpend ? (
                <BarChart
                  categories={[spendCategory]}
                  data={chartData}
                  index="date"
                  valueFormatter={formatPiTokens}
                />
              ) : (
                <Text type="secondary">{t('org.usageEmpty')}</Text>
              )}
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('org.memberUsageTitle')}</Text>
              {usageBars.length > 0 ? (
                <BarList data={usageBars} valueFormatter={formatPiTokens} />
              ) : null}
              <div className={aicoPanelStyles.tableScroll}>
                <Table
                  dataSource={dashboard?.members || []}
                  pagination={false}
                  rowKey="memberId"
                  scroll={AICO_TABLE_SCROLL}
                  size="middle"
                  columns={[
                    {
                      dataIndex: 'publicCode',
                      ellipsis: true,
                      title: t('org.columns.publicId'),
                      render: (v: string | null, row) => v || row.userId.slice(0, 12),
                    },
                    {
                      dataIndex: 'email',
                      ellipsis: true,
                      title: t('org.columns.email'),
                      render: (v: string | null) => v || '—',
                    },
                    {
                      dataIndex: 'username',
                      ellipsis: true,
                      title: t('org.columns.username'),
                      render: (v: string | null) => v || '—',
                    },
                    { dataIndex: 'role', title: t('org.columns.role') },
                    {
                      dataIndex: 'teamName',
                      ellipsis: true,
                      title: t('org.columns.team'),
                      render: (v: string | null) => v || t('org.unspecifiedTeam'),
                    },
                    {
                      dataIndex: 'period',
                      title: t('org.columns.period'),
                      render: (v: string | null) => t(periodLabelKey(v)),
                    },
                    {
                      dataIndex: 'periodAmountMicroUsd',
                      title: t('org.columns.limit'),
                      render: (v: string) => <PiAmount value={walletTokensFromMicroUsd(v)} />,
                    },
                    {
                      dataIndex: 'settledUsageMicroUsd',
                      title: t('org.columns.used'),
                      render: (v: string) => <PiAmount value={walletTokensFromMicroUsd(v)} />,
                    },
                    {
                      dataIndex: 'remainingMicroUsd',
                      title: t('org.columns.remaining'),
                      render: (v: string) => <PiAmount value={walletTokensFromMicroUsd(v)} />,
                    },
                    {
                      dataIndex: 'nextRenewalAt',
                      title: t('org.columns.nextRenewal'),
                      render: (v: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '—'),
                    },
                    {
                      key: 'pending',
                      title: t('org.columns.pending'),
                      render: (_, row) =>
                        row.pendingPeriod
                          ? `${t(periodLabelKey(row.pendingPeriod))} ${pi(row.pendingPeriodAmountMicroUsd)}`
                          : '—',
                    },
                    {
                      dataIndex: 'renewalStatus',
                      title: t('org.columns.renewalStatus'),
                      render: (v: string | null) => {
                        const key = renewalStatusLabelKey(v);
                        return key ? t(key) : v || '—';
                      },
                    },
                  ]}
                />
              </div>
            </Flexbox>
          </Block>
        </Flexbox>
      )}

      {tab === 'members' && (
        <Flexbox gap={16}>
          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Text strong>{t('org.invite.title')}</Text>
              <Form form={form} layout="vertical" variant="plain">
                <Flexbox horizontal gap={12} wrap="wrap">
                  <Form.Field
                    required
                    label={t('org.invite.type')}
                    name="identifierType"
                    style={{ minWidth: 140 }}
                  >
                    <Select
                      disabled={readOnly}
                      options={[
                        { label: t('org.invite.email'), value: 'email' },
                        { label: t('org.invite.phone'), value: 'phone' },
                      ]}
                      onChange={() => {
                        form.setValue('identifierValue', '');
                      }}
                    />
                  </Form.Field>
                  <Form.Field
                    required
                    label={inviteType === 'phone' ? t('org.invite.phone') : t('org.invite.email')}
                    name="identifierValue"
                    style={{ flex: 1, minWidth: 220 }}
                  >
                    <Input
                      autoComplete={inviteType === 'phone' ? 'tel' : 'email'}
                      disabled={readOnly}
                      inputMode={inviteType === 'phone' ? 'tel' : 'email'}
                      type={inviteType === 'phone' ? 'tel' : 'email'}
                      placeholder={
                        inviteType === 'phone'
                          ? t('org.invite.phonePlaceholder')
                          : t('org.invite.emailPlaceholder')
                      }
                    />
                  </Form.Field>
                  <Form.Field
                    required
                    label={t('org.invite.role')}
                    name="role"
                    style={{ minWidth: 160 }}
                  >
                    <Select
                      disabled={readOnly}
                      options={[
                        { label: t('org.role.admin'), value: 'admin' },
                        { label: t('org.role.member'), value: 'member' },
                      ]}
                    />
                  </Form.Field>
                </Flexbox>
                <Button disabled={readOnly} htmlType="submit" loading={inviting} type="primary">
                  {t('org.invite.submit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('org.allocateTitle')}</Text>
              <Text type="secondary">{t('org.allocateHint')}</Text>
              <Form form={allocForm} layout="vertical" variant="plain">
                <Flexbox horizontal gap={12} wrap="wrap">
                  <Form.Field
                    required
                    label={t('org.member')}
                    name="orgMemberId"
                    style={{ flex: 1, minWidth: 220 }}
                  >
                    <Select
                      disabled={readOnly}
                      style={{ width: '100%' }}
                      options={(roster?.members || []).map((m) => {
                        const identity = m.email || m.username || m.publicCode || m.userId;
                        return {
                          label: `${identity} (${m.role})`,
                          value: m.id,
                        };
                      })}
                    />
                  </Form.Field>
                  <Form.Field
                    required
                    label={t('org.allocatePeriod')}
                    name="period"
                    style={{ minWidth: 160 }}
                  >
                    <Select
                      disabled={readOnly}
                      style={{ width: '100%' }}
                      options={[
                        { label: t('org.period.daily'), value: 'daily' },
                        { label: t('org.period.weekly'), value: 'weekly' },
                        { label: t('org.period.monthly'), value: 'monthly' },
                      ]}
                    />
                  </Form.Field>
                  <MemberBudgetField form={allocForm} readOnly={readOnly} />
                </Flexbox>
                <Text type="secondary">{t('org.allocatePeriodHint')}</Text>
                {allocPeriod ? (
                  <Text type="secondary">
                    {t('org.period.nextBoundary', { time: nextUtcBoundaryLocal(allocPeriod) })}
                  </Text>
                ) : null}
                {(() => {
                  const current = (dashboard?.members || []).find(
                    (m) => m.memberId === allocMemberId,
                  );
                  if (!current?.period || !allocPeriod || current.period === allocPeriod)
                    return null;
                  if (Number(current.periodAmountUsd) <= 0) return null;
                  return (
                    <Text type="secondary">
                      {t('org.allocatePeriodChangeWarn', {
                        current: t(periodLabelKey(current.period)),
                        next: t(periodLabelKey(allocPeriod)),
                      })}
                    </Text>
                  );
                })()}
                <Button disabled={readOnly} htmlType="submit" loading={busy} type="primary">
                  {t('org.allocateSubmit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('org.membersTitle')}</Text>
              <div className={aicoPanelStyles.tableScroll}>
                <Table
                  dataSource={roster?.members || []}
                  loading={loadingRoster}
                  pagination={false}
                  rowKey="id"
                  scroll={AICO_TABLE_SCROLL}
                  columns={[
                    {
                      dataIndex: 'publicCode',
                      ellipsis: true,
                      title: t('org.columns.publicId'),
                      render: (v: string | null, row) => v || row.userId.slice(0, 12),
                    },
                    {
                      dataIndex: 'email',
                      ellipsis: true,
                      title: t('org.columns.email'),
                      render: (v: string | null) => v || '—',
                    },
                    {
                      dataIndex: 'username',
                      ellipsis: true,
                      title: t('org.columns.username'),
                      render: (v: string | null) => v || '—',
                    },
                    { dataIndex: 'role', title: t('org.columns.role') },
                    { dataIndex: 'status', title: t('org.columns.status') },
                    {
                      key: 'team',
                      title: t('org.columns.team'),
                      render: (_, row) => (
                        <Select
                          disabled={readOnly}
                          placeholder={t('org.assignTeam')}
                          style={{ minWidth: 140 }}
                          options={(teams || []).map((team) => ({
                            label: team.name,
                            value: team.id,
                          }))}
                          onChange={async (teamId) => {
                            if (!selectedOrgId || readOnly) return;
                            await lambdaClient.organization.assignMemberToTeam.mutate({
                              orgId: selectedOrgId,
                              orgMemberId: row.id,
                              teamId,
                            });
                            toast.success(t('org.teamAssigned'));
                            await refreshAll();
                          }}
                        />
                      ),
                    },
                    {
                      key: 'actions',
                      title: t('org.columns.actions'),
                      render: (_, row) =>
                        row.role === 'owner' || readOnly ? null : (
                          <Flexbox horizontal gap={4}>
                            <Button
                              size="small"
                              type="text"
                              onClick={() => {
                                if (!selectedOrgId) return;
                                confirmModal({
                                  content: t('org.reclaimConfirmContent', { email: row.email }),
                                  okText: t('org.reclaim'),
                                  onOk: async () => {
                                    try {
                                      const result =
                                        await lambdaClient.organization.revokeMemberBudget.mutate({
                                          orgId: selectedOrgId,
                                          orgMemberId: row.id,
                                        });
                                      toast.success(
                                        t('org.reclaimSuccess', {
                                          usd: Number(result.reclaimedUsd).toFixed(2),
                                        }),
                                      );
                                      await refreshAll();
                                    } catch (error) {
                                      toastAicoError(error, t, 'org.reclaimFailed');
                                    }
                                  },
                                  title: t('org.reclaimConfirmTitle'),
                                });
                              }}
                            >
                              {t('org.reclaim')}
                            </Button>
                            <Button
                              size="small"
                              type="text"
                              onClick={() => {
                                if (!selectedOrgId) return;
                                confirmModal({
                                  content: t('org.removeConfirmContent', { email: row.email }),
                                  okButtonProps: { danger: true },
                                  okText: t('org.remove'),
                                  onOk: async () => {
                                    try {
                                      await lambdaClient.organization.removeMember.mutate({
                                        memberId: row.id,
                                        orgId: selectedOrgId,
                                      });
                                      toast.success(t('org.removeSuccess'));
                                      await refreshAll();
                                    } catch (error) {
                                      toastAicoError(error, t, 'org.removeFailed');
                                    }
                                  },
                                  title: t('org.removeConfirmTitle'),
                                });
                              }}
                            >
                              {t('org.remove')}
                            </Button>
                          </Flexbox>
                        ),
                    },
                  ]}
                />
              </div>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('org.pendingInvites')}</Text>
              <div className={aicoPanelStyles.tableScroll}>
                <Table
                  dataSource={roster?.invites || []}
                  loading={loadingRoster}
                  pagination={false}
                  rowKey="id"
                  scroll={AICO_TABLE_SCROLL}
                  columns={[
                    { dataIndex: 'identifierType', title: t('org.columns.type') },
                    {
                      dataIndex: 'identifierValue',
                      ellipsis: true,
                      title: t('org.columns.value'),
                    },
                    { dataIndex: 'role', title: t('org.columns.role') },
                    {
                      key: 'actions',
                      title: t('org.columns.actions'),
                      render: (_, row) => (
                        <Flexbox horizontal gap={4}>
                          <Button
                            size="small"
                            type="text"
                            onClick={async () => {
                              if (!selectedOrgId) return;
                              try {
                                const result = await lambdaClient.organization.getInviteLink.query({
                                  inviteId: row.id,
                                  orgId: selectedOrgId,
                                });
                                presentInviteLink(result.inviteUrl);
                              } catch (error) {
                                toastAicoError(error, t, 'org.invite.showLinkFailed');
                              }
                            }}
                          >
                            {t('org.invite.showLink')}
                          </Button>
                          <Button
                            disabled={readOnly}
                            size="small"
                            type="text"
                            onClick={async () => {
                              if (!selectedOrgId || readOnly) return;
                              // QA W05: report success/failure explicitly — a
                              // silent await left admins unsure whether the
                              // invite was actually revoked.
                              try {
                                await lambdaClient.organization.revokeInvite.mutate({
                                  inviteId: row.id,
                                  orgId: selectedOrgId,
                                });
                                toast.success(t('org.invite.revoked'));
                                await mutate();
                              } catch (error) {
                                toastAicoError(error, t, 'org.invite.revokeFailed');
                              }
                            }}
                          >
                            {t('org.revoke')}
                          </Button>
                        </Flexbox>
                      ),
                    },
                  ]}
                />
              </div>
            </Flexbox>
          </Block>
        </Flexbox>
      )}

      {tab === 'teams' && (
        <Flexbox gap={16}>
          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Text strong>{t('org.teamsTitle')}</Text>
              <Text type="secondary">{t('org.teamsHint')}</Text>
              <Form form={teamForm} layout="vertical" variant="plain">
                <Flexbox horizontal align="start" gap={12} wrap="wrap">
                  <Form.Field required name="name">
                    <Input disabled={readOnly} placeholder={t('org.teamName')} />
                  </Form.Field>
                  <Button disabled={readOnly} htmlType="submit" loading={busy}>
                    {t('org.teamCreate')}
                  </Button>
                </Flexbox>
              </Form>
              <div className={aicoPanelStyles.tableScroll}>
                <Table
                  dataSource={teams || []}
                  pagination={false}
                  rowKey="id"
                  scroll={AICO_TABLE_SCROLL}
                  columns={[
                    { dataIndex: 'name', ellipsis: true, title: t('org.columns.team') },
                    {
                      dataIndex: 'isDefault',
                      title: t('org.columns.default'),
                      render: (v: boolean) => (v ? '✓' : ''),
                    },
                    {
                      dataIndex: 'modelIds',
                      title: t('org.columns.models'),
                      render: (ids: string[]) =>
                        ids?.length ? (
                          <Flexbox horizontal gap={4} wrap="wrap">
                            {ids.map((id) => (
                              <Tag key={id}>{id}</Tag>
                            ))}
                          </Flexbox>
                        ) : (
                          t('org.noModelsGranted')
                        ),
                    },
                    {
                      key: 'actions',
                      title: t('org.columns.actions'),
                      render: (_, row) =>
                        row.isDefault || readOnly ? null : (
                          <Button
                            size="small"
                            type="text"
                            onClick={async () => {
                              if (!selectedOrgId) return;
                              await lambdaClient.organization.deleteTeam.mutate({
                                orgId: selectedOrgId,
                                teamId: row.id,
                              });
                              await mutateTeams();
                            }}
                          >
                            {t('org.delete')}
                          </Button>
                        ),
                    },
                  ]}
                />
              </div>
              {selectedOrgId && (
                <TeamModelsForm
                  orgId={selectedOrgId}
                  readOnly={readOnly}
                  teams={teams || []}
                  onSaved={mutateTeams}
                />
              )}
            </Flexbox>
          </Block>
        </Flexbox>
      )}

      {tab === 'wallet' && (
        <Flexbox gap={16}>
          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Flexbox horizontal align="center" gap={8}>
                <Building2Icon size={18} />
                <Text strong>{t('org.walletTitle')}</Text>
              </Flexbox>
              <Text>
                {t('org.walletPi')}:{' '}
                <PiAmount
                  style={{ fontWeight: 600 }}
                  value={walletTokensFromMicroUsd(
                    wallet?.balanceMicroUsd ?? dashboard?.balanceMicroUsd,
                  )}
                />
              </Text>
              <Flexbox horizontal align="center" gap={8}>
                <Text strong>{t('org.onlineTopupTitle')}</Text>
                <Tag>{t('wallet.onlineTopupSoon')}</Tag>
              </Flexbox>
              <Text type="secondary">{t('org.onlineTopupDisabledHint')}</Text>
              <Text type="secondary">{t('org.walletManualHint')}</Text>
              <Form form={topupForm} layout="vertical" variant="plain">
                <FxTopupFields
                  disabled
                  form={topupForm}
                  fxRate={fx?.tomanPerUsd}
                  fxSource={fx?.source}
                  tomanLabelKey="org.amountToman"
                />
                <Button disabled type="primary">
                  {t('org.onlineTopupSubmit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Flexbox className={styles.dangerCard} gap={12}>
            <Text strong>{t('org.sweep.cardTitle')}</Text>
            <Text type="secondary">{t('org.sweep.cardHint')}</Text>
            <Flexbox horizontal>
              <Button
                danger
                disabled={readOnly || !currentOrg}
                onClick={() => {
                  if (!currentOrg) return;
                  createBudgetSweepModal({
                    executeSweep: (batchId) =>
                      lambdaClient.organization.sweepAllMemberBudgets.mutate({
                        confirm: true,
                        idempotencyKey: batchId,
                        orgId: currentOrg.id,
                      }),
                    loadPreview: () =>
                      lambdaClient.organization.previewMemberBudgetSweep.query({
                        orgId: currentOrg.id,
                      }),
                    onCompleted: () => void refreshAll(),
                    orgName: currentOrg.name,
                  });
                }}
              >
                {t('org.sweep.open')}
              </Button>
            </Flexbox>
          </Flexbox>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('org.txTitle')}</Text>
              <Text type="secondary">{t('org.txHint')}</Text>
              {rangePicker}
              {(txHistory || []).length > 0 ? (
                <div className={aicoPanelStyles.tableScroll}>
                  <Table
                    dataSource={txHistory || []}
                    pagination={{ pageSize: 20 }}
                    rowKey="id"
                    scroll={AICO_TABLE_SCROLL}
                    size="middle"
                    columns={[
                      {
                        dataIndex: 'createdAt',
                        title: t('wallet.columns.date'),
                        render: (v: string) => new Date(v).toLocaleString(),
                      },
                      { dataIndex: 'type', title: t('wallet.columns.type') },
                      {
                        dataIndex: 'amountToman',
                        title: t('wallet.columns.toman'),
                        render: (v: string) => Number(v).toLocaleString(),
                      },
                      {
                        dataIndex: 'walletChangeMicroUsd',
                        title: t('wallet.columns.pi'),
                        render: (v: string) => pi(v),
                      },
                      {
                        dataIndex: 'description',
                        ellipsis: true,
                        title: t('org.txDescription'),
                        render: (v: string | null) => v || '—',
                      },
                    ]}
                  />
                </div>
              ) : (
                <Text type="secondary">{t('org.txEmpty')}</Text>
              )}
            </Flexbox>
          </Block>
        </Flexbox>
      )}

      {tab === 'settings' && isOwner && currentOrg && (
        <Flexbox gap={16}>
          <Flexbox className={styles.dangerCard} gap={12}>
            <Text strong>{t('org.danger.title')}</Text>
            <Text type="secondary">{t('org.danger.warning')}</Text>
            {Number(wallet?.balanceMicroUsd ?? 0) !== 0 && (
              <Text>
                {t('org.danger.balanceLost')}{' '}
                <PiAmount
                  style={{ fontWeight: 600 }}
                  value={walletTokensFromMicroUsd(
                    wallet?.balanceMicroUsd ?? dashboard?.balanceMicroUsd,
                  )}
                />
              </Text>
            )}
            <Text type="secondary">{t('org.danger.confirmLabel')}</Text>
            <Input
              disabled={readOnly}
              placeholder={t('org.danger.confirmPlaceholder', { name: currentOrg.name })}
              value={deleteConfirmName}
              onChange={(e) => setDeleteConfirmName(e.target.value)}
            />
            <Button
              danger
              disabled={readOnly || deleteConfirmName !== currentOrg.name}
              loading={busy}
              onClick={() => void handleDeleteOrganization()}
            >
              {t('org.danger.delete')}
            </Button>
          </Flexbox>
        </Flexbox>
      )}

      <Text type="secondary">
        <Link to="/wallet">{t('org.linkWallet')}</Link>
      </Text>
    </Flexbox>
  );
};

export default OrgAdminMembers;
