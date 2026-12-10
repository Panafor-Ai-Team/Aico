'use client';

/**
 * Platform admin UI — control-plane SPA only (`SPA_TARGET=control-plane`).
 * Talks to `@aico/control-plane` via `controlPlaneClient` (not the product lambda).
 */

import { uuid } from '@lobechat/utils';
import {
  Block,
  Button,
  Flexbox,
  Input,
  InputNumber,
  Select,
  Switch,
  Table,
  Tabs,
  Tag,
  Text,
  TextArea,
  toast,
} from '@lobehub/ui';
import { Form, useForm } from '@lobehub/ui/form';
import { Building2Icon, RefreshCwIcon, ShieldIcon, WalletIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mutate as globalMutate } from 'swr';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import StatisticCard from '@/components/StatisticCard';
import {
  type FxTopupChargeField,
  FxTopupFields,
  type FxTopupFormValues,
  resolveFxTopupPayload,
} from '@/features/AicoBilling/FxTopupFields';
import { groupedNumberInputProps } from '@/features/AicoBilling/groupedNumberInput';
import { formatIsolatedCoefficient } from '@/features/AicoBilling/piToken';
import { AICO_TABLE_SCROLL, aicoPanelStyles } from '@/features/AicoPanels';
import { EMAIL_REGEX } from '@/features/Auth/SignIn/SignInEmailStep';
import { createBudgetSweepModal } from '@/features/OrgAdmin/BudgetSweepModal';
import {
  ManualReasonInput,
  refreshManualReasons,
} from '@/features/PlatformAdmin/ManualReasonInput';
import {
  MODEL_MULTIPLIERS_SWR_KEY,
  ModelMultiplierTable,
} from '@/features/PlatformAdmin/ModelMultiplierTable';
import { ReconciliationSection } from '@/features/PlatformAdmin/ReconciliationSection';
import { UsageMultiplierSection } from '@/features/PlatformAdmin/UsageMultiplierSection';
import { UserDebitSection } from '@/features/PlatformAdmin/UserDebitSection';
import { useClientDataSWR } from '@/libs/swr';
import { controlPlaneClient } from '@/libs/trpc/client/controlPlane';

const usd = (n: number | string | undefined | null) => `$${Number(n ?? 0).toFixed(2)}`;

/**
 * Row shape for the audit-log table. Declared once because the columns array
 * infers its record type from the first column that annotates one — annotating
 * two columns with different partial shapes made them conflict.
 */
interface AuditRow {
  orgId?: string | null;
  userId?: string | null;
}

export const PlatformAdminPanel = () => {
  const { t } = useTranslation('aico');
  const [tab, setTab] = useState('overview');
  const [creditChargeField, setCreditChargeField] = useState<FxTopupChargeField>('toman');
  /**
   * FIN-013: one key per in-flight credit attempt, held until the credit is
   * known to have landed. A retry after a failure reuses it, so the second
   * attempt resolves to the same transaction instead of crediting again.
   */
  const creditIdempotencyKeyRef = useRef<string | null>(null);
  const [userCreditChargeField, setUserCreditChargeField] = useState<FxTopupChargeField>('toman');
  const userCreditIdempotencyKeyRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data, error, isLoading, mutate } = useClientDataSWR('aico-platform-orgs', () =>
    controlPlaneClient.platformAdmin.listOrganizations.query({ page: 1, pageSize: 50 }),
  );

  const { data: financials, mutate: mutateFinancials } = useClientDataSWR(
    'aico-platform-financials',
    () => controlPlaneClient.platformAdmin.getPlatformFinancials.query(),
  );
  const { data: fx, mutate: mutateFx } = useClientDataSWR('aico-fx', () =>
    controlPlaneClient.platformAdmin.getFxRate.query(),
  );
  // Summary card only — the editor below owns its own key. No `providerId`, so
  // this is the rate for whichever provider is actually live.
  const { data: usageMultiplier } = useClientDataSWR('aico-usage-multiplier', () =>
    controlPlaneClient.platformAdmin.getUsageMultiplier.query(),
  );
  const { data: master } = useClientDataSWR('aico-platform-master', () =>
    controlPlaneClient.platformAdmin.getMasterAccountStatus.query(),
  );
  const { data: trialConfig, mutate: mutateTrial } = useClientDataSWR('aico-trial-config', () =>
    controlPlaneClient.platformAdmin.getTrialConfig.query(),
  );
  const { data: userWallets, mutate: mutateUserWallets } = useClientDataSWR(
    'aico-user-wallets',
    () => controlPlaneClient.platformAdmin.listUserWallets.query(),
  );
  const { data: modelSync, mutate: mutateModelSync } = useClientDataSWR(
    'aico-openrouter-model-sync',
    () => controlPlaneClient.platformAdmin.getOpenRouterModelSyncStatus.query(),
  );
  const { data: modelSyncHistory, mutate: mutateModelSyncHistory } = useClientDataSWR(
    'aico-openrouter-model-sync-history',
    () => controlPlaneClient.platformAdmin.listOpenRouterModelSyncHistory.query({ limit: 15 }),
  );

  const fxForm = useForm<{ tomanPerUsd?: number }>({
    onSubmit: async (values) => {
      if (values.tomanPerUsd == null) return;
      setBusy(true);
      try {
        await controlPlaneClient.platformAdmin.updateFxRate.mutate({
          tomanPerUsd: values.tomanPerUsd,
        });
        toast.success(t('platform.fxSaved'));
        await Promise.all([mutateFx(), mutateFinancials()]);
      } catch (err) {
        toastAicoError(err, t, 'platform.fxFailed');
      } finally {
        setBusy(false);
      }
    },
  });

  const createForm = useForm<{ managerEmail: string; name: string }>({
    initialValues: { managerEmail: '', name: '' },
    onSubmit: async (values) => {
      setBusy(true);
      try {
        await controlPlaneClient.platformAdmin.createOrganization.mutate(values);
        toast.success(t('platform.created'));
        createForm.reset();
        await mutate();
      } catch (err) {
        toastAicoError(err, t, 'platform.createFailed');
      } finally {
        setBusy(false);
      }
    },
  });

  const assignForm = useForm<{
    managerEmail: string;
    orgId: string;
    role: 'owner' | 'admin';
  }>({
    initialValues: { managerEmail: '', orgId: '', role: 'admin' },
    onSubmit: async (values) => {
      setBusy(true);
      try {
        await controlPlaneClient.platformAdmin.assignManager.mutate(values);
        toast.success(t('platform.assigned'));
        await mutate();
      } catch (err) {
        toastAicoError(err, t, 'platform.assignFailed');
      } finally {
        setBusy(false);
      }
    },
  });

  const trialForm = useForm<{
    allowedModelIds: string;
    durationDays: number;
    enabled: boolean;
    maxRequests?: number | null;
    trialBudgetUsd?: number;
  }>({
    initialValues: {
      allowedModelIds: '',
      durationDays: 3,
      enabled: false,
      maxRequests: null,
      trialBudgetUsd: undefined,
    },
    onSubmit: async (values) => {
      setBusy(true);
      try {
        const allowedModelIds = (values.allowedModelIds || '')
          .split(/[,\n]/)
          .map((s: string) => s.trim())
          .filter(Boolean);
        await controlPlaneClient.platformAdmin.updateTrialConfig.mutate({
          allowedModelIds,
          durationDays: values.durationDays,
          enabled: values.enabled,
          maxRequests: values.maxRequests ?? null,
          // updateTrialConfig takes `z.string().optional()` — sending the
          // raw InputNumber value failed zod validation at runtime.
          trialBudgetUsd:
            values.trialBudgetUsd === undefined ? undefined : String(values.trialBudgetUsd),
        });
        toast.success(t('platform.trialSaved'));
        await mutateTrial();
      } catch (err) {
        toastAicoError(err, t, 'platform.trialFailed');
      } finally {
        setBusy(false);
      }
    },
  });

  const deactivateForm = useForm<{ reason: string; userId: string }>({
    initialValues: { reason: '', userId: '' },
    onSubmit: async (values) => {
      if (!window.confirm(t('platform.deactivateConfirm'))) return;
      setBusy(true);
      try {
        await controlPlaneClient.platformAdmin.deactivateUser.mutate({
          reason: values.reason,
          userId: values.userId,
        });
        toast.success(t('platform.deactivateSuccess'));
        deactivateForm.reset();
        await mutateUserWallets();
      } catch (err) {
        toastAicoError(err, t, 'platform.deactivateConfirm');
      } finally {
        setBusy(false);
      }
    },
  });

  const creditForm = useForm<FxTopupFormValues & { description?: string; orgId?: string }>({
    onSubmit: async (values) => {
      const payload = resolveFxTopupPayload(values, creditChargeField);
      if (!payload || !values.orgId || !values.description) return;
      creditIdempotencyKeyRef.current ??= uuid();
      setBusy(true);
      try {
        await controlPlaneClient.platformAdmin.addManualCredit.mutate({
          ...payload,
          description: values.description,
          idempotencyKey: creditIdempotencyKeyRef.current,
          orgId: values.orgId,
        });
        toast.success(t('platform.credited'));
        creditIdempotencyKeyRef.current = null;
        creditForm.resetField('amountToman');
        creditForm.resetField('amountUsd');
        creditForm.resetField('description');
        await Promise.all([mutate(), mutateFinancials(), refreshManualReasons('credit')]);
      } catch (err) {
        toastAicoError(err, t, 'platform.creditFailed');
      } finally {
        setBusy(false);
      }
    },
    // Editing the form starts a new logical credit, so the held key
    // cannot make the next submit resolve to the previous amount.
    onValuesChange: () => {
      creditIdempotencyKeyRef.current = null;
    },
  });

  const userCreditForm = useForm<
    FxTopupFormValues & { description?: string; email?: string; userId?: string }
  >({
    onSubmit: async (values) => {
      if (!values.email && !values.userId) {
        toast.error(t('platform.userCreditTargetRequired'));
        return;
      }
      const payload = resolveFxTopupPayload(values, userCreditChargeField);
      if (!payload || !values.description) return;
      userCreditIdempotencyKeyRef.current ??= uuid();
      setBusy(true);
      try {
        await controlPlaneClient.platformAdmin.addManualUserCredit.mutate({
          ...payload,
          description: values.description,
          email: values.email || undefined,
          idempotencyKey: userCreditIdempotencyKeyRef.current,
          userId: values.userId || undefined,
        });
        toast.success(t('platform.userCredited'));
        userCreditIdempotencyKeyRef.current = null;
        userCreditForm.resetField('amountToman');
        userCreditForm.resetField('amountUsd');
        userCreditForm.resetField('description');
        await Promise.all([mutateUserWallets(), mutateFinancials(), refreshManualReasons('credit')]);
      } catch (err) {
        toastAicoError(err, t, 'platform.userCreditFailed');
      } finally {
        setBusy(false);
      }
    },
    onValuesChange: () => {
      userCreditIdempotencyKeyRef.current = null;
    },
  });

  useEffect(() => {
    if (trialConfig) {
      trialForm.setValues({
        allowedModelIds: (trialConfig.allowedModelIds || []).join(', '),
        durationDays: trialConfig.durationDays,
        enabled: trialConfig.enabled,
        maxRequests: trialConfig.maxRequests,
        // The server carries USD as a decimal *string* (microUsdToDecimalString)
        // while the control is an InputNumber, so convert at the boundary.
        trialBudgetUsd:
          trialConfig.trialBudgetUsd === undefined ? undefined : Number(trialConfig.trialBudgetUsd),
      });
    }
  }, [trialConfig, trialForm]);

  useEffect(() => {
    if (fx?.tomanPerUsd != null) {
      fxForm.setValues({ tomanPerUsd: fx.tomanPerUsd });
    }
  }, [fx?.tomanPerUsd, fxForm]);

  if (error) {
    const code = (error as { data?: { code?: string } })?.data?.code;
    // Auth / non-admin should never reach this panel — gate handles those.
    if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN') {
      return null;
    }
    return (
      <Flexbox className={aicoPanelStyles.page} gap={8}>
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={8}>
            <Text strong>{t('platform.loadErrorTitle')}</Text>
            <Text type="secondary">
              {t('platform.loadErrorDesc', {
                message: (error as Error)?.message || code || 'unknown',
              })}
            </Text>
          </Flexbox>
        </Block>
      </Flexbox>
    );
  }

  return (
    <Flexbox className={aicoPanelStyles.page} gap={20}>
      <Flexbox gap={4}>
        <Flexbox horizontal align="center" gap={8} wrap="wrap">
          <ShieldIcon size={20} />
          <Text strong as="h1" style={{ fontSize: 22, margin: 0 }}>
            {t('platform.title')}
          </Text>
        </Flexbox>
        <Text type="secondary">{t('platform.subtitle')}</Text>
      </Flexbox>

      <div className={aicoPanelStyles.grid}>
        <StatisticCard
          title={t('platform.revenue')}
          statistic={{
            prefix: <WalletIcon size={16} />,
            value: Number(financials?.totalRevenueToman ?? 0).toLocaleString(),
          }}
        />
        <StatisticCard
          title={t('platform.usdCredited')}
          statistic={{
            value: usd(financials?.totalUsdCredited),
          }}
        />
        <StatisticCard
          title={t('platform.b2cWallets')}
          statistic={{
            value: `${financials?.b2cWalletCount ?? 0} / ${usd(financials?.b2cBalanceUsd)}`,
          }}
        />
        <StatisticCard
          title={t('platform.openRouterUsage')}
          statistic={{
            value: usd(financials?.totalOpenRouterCostUsd ?? master?.totalObservedUsageUsd),
          }}
        />
        <StatisticCard
          title={t('platform.multiplierCard')}
          statistic={{
            value: formatIsolatedCoefficient((usageMultiplier?.multiplierBp ?? 12_000) / 10_000),
          }}
        />
        <StatisticCard
          title={t('platform.fxCard')}
          statistic={{
            value: Number(fx?.tomanPerUsd ?? 0).toLocaleString(),
          }}
        />
      </div>

      <div className={aicoPanelStyles.tabs}>
        <Tabs
          activeKey={tab}
          items={[
            { key: 'overview', label: t('platform.tabs.overview') },
            { key: 'orgs', label: t('platform.tabs.orgs') },
            { key: 'models', label: t('platform.tabs.models') },
            { key: 'trial', label: t('platform.tabs.trial') },
            { key: 'wallets', label: t('platform.tabs.wallets') },
            { key: 'credits', label: t('platform.tabs.credits') },
          ]}
          onChange={setTab}
        />
      </div>

      {tab === 'overview' && <ReconciliationSection />}

      {tab === 'overview' && (
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={12}>
            <Text strong>{t('platform.fxTitle')}</Text>
            <Text type="secondary">{t('platform.fxHint', { source: fx?.source ?? '—' })}</Text>
            <Form form={fxForm} layout="vertical" variant="plain">
              <Flexbox horizontal align="end" gap={12} wrap="wrap">
                <Form.Field
                  required
                  label={t('platform.fxLabel')}
                  name="tomanPerUsd"
                  validate={(value?: number) => {
                    if (typeof value !== 'number' || value < 1) return t('platform.fxLabel');
                  }}
                >
                  <InputNumber
                    {...groupedNumberInputProps}
                    max={10_000_000}
                    min={1}
                    style={{ minWidth: 180 }}
                  />
                </Form.Field>
                <Button htmlType="submit" loading={busy} type="primary">
                  {t('platform.fxSave')}
                </Button>
              </Flexbox>
            </Form>
          </Flexbox>
        </Block>
      )}

      {tab === 'overview' && <UsageMultiplierSection />}

      {tab === 'overview' && (
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={12}>
            <Text strong>{t('platform.recentTx')}</Text>
            <div className={aicoPanelStyles.tableScroll}>
              <Table
                dataSource={financials?.recentTransactions || []}
                pagination={{ pageSize: 15 }}
                rowKey="id"
                scroll={AICO_TABLE_SCROLL}
                size="middle"
                columns={[
                  { dataIndex: 'type', title: t('wallet.columns.type') },
                  {
                    dataIndex: 'walletChangeUsd',
                    title: t('wallet.columns.usd'),
                    render: (v) => (v == null ? '—' : Number(v).toFixed(4)),
                  },
                  {
                    dataIndex: 'amountToman',
                    title: t('wallet.columns.toman'),
                    render: (v: number) => v?.toLocaleString?.() ?? v,
                  },
                  {
                    dataIndex: 'actorEmail',
                    ellipsis: true,
                    title: t('platform.columns.actor'),
                    render: (v: string | null) => v || '—',
                  },
                  {
                    dataIndex: 'orgName',
                    ellipsis: true,
                    title: t('platform.columns.org'),
                    render: (v: string | null, row: AuditRow) =>
                      v || (row.orgId ? row.orgId.slice(0, 12) : '—'),
                  },
                  {
                    dataIndex: 'userEmail',
                    ellipsis: true,
                    title: t('platform.columns.userId'),
                    render: (v: string | null, row: AuditRow) =>
                      v || (row.userId ? row.userId.slice(0, 12) : '—'),
                  },
                  {
                    dataIndex: 'description',
                    ellipsis: true,
                    title: t('platform.columns.description'),
                    render: (v: string | null) => v || '—',
                  },
                  {
                    dataIndex: 'createdAt',
                    title: t('wallet.columns.date'),
                    render: (v: string | Date) => new Date(v).toLocaleString(),
                  },
                ]}
              />
            </div>
          </Flexbox>
        </Block>
      )}

      {tab === 'orgs' && (
        <Flexbox gap={16}>
          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Flexbox horizontal align="center" gap={8}>
                <Building2Icon size={18} />
                <Text strong>{t('platform.createOrg')}</Text>
              </Flexbox>
              <Form form={createForm} layout="vertical" variant="plain">
                <div className={aicoPanelStyles.formRow}>
                  <Form.Field
                    required
                    label={t('platform.orgName')}
                    name="name"
                    style={{ flex: 1, minWidth: 200 }}
                  >
                    <Input />
                  </Form.Field>
                  <Form.Field
                    required
                    label={t('platform.managerEmail')}
                    name="managerEmail"
                    style={{ flex: 1, minWidth: 220 }}
                    validate={(value: string) => {
                      if (!value || !EMAIL_REGEX.test(value.trim())) {
                        return t('platform.managerEmail');
                      }
                    }}
                  >
                    <Input />
                  </Form.Field>
                </div>
                <Button htmlType="submit" loading={busy} type="primary">
                  {t('platform.createSubmit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Text strong>{t('platform.assignManager')}</Text>
              <Form form={assignForm} layout="vertical" variant="plain">
                <div className={aicoPanelStyles.formRow}>
                  <Form.Field
                    required
                    label={t('platform.orgId')}
                    name="orgId"
                    style={{ minWidth: 200 }}
                  >
                    <Select
                      style={{ width: '100%' }}
                      options={(data?.items || []).map((o) => ({
                        label: `${o.name}${o.publicCode ? ` · ${o.publicCode}` : ''}`,
                        value: o.id,
                      }))}
                    />
                  </Form.Field>
                  <Form.Field
                    required
                    label={t('platform.managerEmail')}
                    name="managerEmail"
                    style={{ minWidth: 220 }}
                    validate={(value: string) => {
                      if (!value || !EMAIL_REGEX.test(value.trim())) {
                        return t('platform.managerEmail');
                      }
                    }}
                  >
                    <Input />
                  </Form.Field>
                  <Form.Field
                    label={t('platform.managerRole')}
                    name="role"
                    style={{ minWidth: 140 }}
                  >
                    <Select
                      options={[
                        { label: 'owner', value: 'owner' },
                        { label: 'admin', value: 'admin' },
                      ]}
                    />
                  </Form.Field>
                </div>
                <Button htmlType="submit" loading={busy} type="primary">
                  {t('platform.assignSubmit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={12}>
              <Text strong>{t('platform.orgsTitle')}</Text>
              <div className={aicoPanelStyles.tableScroll}>
                <Table
                  dataSource={data?.items || []}
                  loading={isLoading}
                  pagination={false}
                  rowKey="id"
                  scroll={AICO_TABLE_SCROLL}
                  columns={[
                    {
                      dataIndex: 'publicCode',
                      title: t('platform.columns.publicId'),
                      render: (v: string) => (v ? <Tag>{v}</Tag> : '—'),
                    },
                    { dataIndex: 'name', ellipsis: true, title: t('platform.columns.name') },
                    {
                      dataIndex: 'status',
                      title: t('platform.columns.status'),
                      render: (v: string) => (
                        <Tag color={v === 'active' ? 'success' : 'warning'}>{v}</Tag>
                      ),
                    },
                    { dataIndex: 'memberCount', title: t('platform.columns.members') },
                    {
                      dataIndex: 'walletBalanceUsd',
                      title: t('platform.columns.walletUsd'),
                      render: (v) => usd(v),
                    },
                    {
                      key: 'actions',
                      title: t('platform.columns.actions'),
                      render: (_, row) => (
                        <Flexbox horizontal gap={8} wrap="wrap">
                          {row.status === 'active' ? (
                            <Button
                              size="small"
                              onClick={async () => {
                                await controlPlaneClient.platformAdmin.suspendOrganization.mutate({
                                  orgId: row.id,
                                });
                                await mutate();
                              }}
                            >
                              {t('platform.suspend')}
                            </Button>
                          ) : (
                            <Button
                              size="small"
                              onClick={async () => {
                                await controlPlaneClient.platformAdmin.activateOrganization.mutate({
                                  orgId: row.id,
                                });
                                await mutate();
                              }}
                            >
                              {t('platform.activate')}
                            </Button>
                          )}
                          <Button
                            danger
                            size="small"
                            onClick={() =>
                              createBudgetSweepModal({
                                executeSweep: (batchId) =>
                                  controlPlaneClient.platformAdmin.sweepOrgMemberBudgets.mutate({
                                    confirm: true,
                                    idempotencyKey: batchId,
                                    orgId: row.id,
                                  }),
                                loadPreview: () =>
                                  controlPlaneClient.platformAdmin.previewOrgBudgetSweep.query({
                                    orgId: row.id,
                                  }),
                                onCompleted: () => void mutate(),
                                orgName: row.name,
                              })
                            }
                          >
                            {t('org.sweep.open')}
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

      {tab === 'models' && <ModelMultiplierTable />}

      {tab === 'models' && (
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={16}>
            <Flexbox horizontal align="center" gap={8}>
              <RefreshCwIcon size={18} />
              <Text strong>{t('platform.modelsTitle')}</Text>
            </Flexbox>
            <Text type="secondary">{t('platform.modelsHint')}</Text>
            <div className={aicoPanelStyles.grid}>
              <StatisticCard
                statistic={{ value: modelSync?.modelCount ?? 0 }}
                title={t('platform.modelsCount')}
              />
              <StatisticCard
                title={t('platform.modelsLastSync')}
                statistic={{
                  value: modelSync?.lastSyncedAt
                    ? new Date(modelSync.lastSyncedAt).toLocaleString()
                    : t('platform.modelsNeverSynced'),
                }}
              />
              <StatisticCard
                title={t('platform.modelsStatus')}
                statistic={{
                  value: modelSync?.lastStatus ?? 'never',
                }}
              />
            </div>
            {modelSync?.lastError ? (
              <Text type="danger">
                {t('platform.modelsLastError', { message: modelSync.lastError })}
              </Text>
            ) : null}
            <Button
              loading={busy}
              type="primary"
              onClick={async () => {
                setBusy(true);
                try {
                  await controlPlaneClient.platformAdmin.syncOpenRouterModels.mutate();
                  toast.success(t('platform.modelsSynced'));
                  await Promise.all([
                    mutateModelSync(),
                    mutateModelSyncHistory(),
                    // A sync can add models; the table below must show them.
                    globalMutate(MODEL_MULTIPLIERS_SWR_KEY),
                  ]);
                } catch (err) {
                  toastAicoError(err, t, 'platform.modelsSyncFailed');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('platform.modelsFetchNow')}
            </Button>
            <Flexbox gap={8}>
              <Text strong>{t('platform.modelsHistory')}</Text>
              {(modelSyncHistory || []).length === 0 ? (
                <Text type="secondary">{t('platform.modelsHistoryEmpty')}</Text>
              ) : (
                (modelSyncHistory || []).map((run) => (
                  <Block className={aicoPanelStyles.section} key={run.id} variant="outlined">
                    <Flexbox gap={8}>
                      <Flexbox
                        horizontal
                        align="center"
                        gap={8}
                        justify="space-between"
                        wrap="wrap"
                      >
                        <Text>
                          {new Date(run.syncedAt).toLocaleString()} · {run.status}
                          {run.triggeredBy ? ` · ${run.triggeredBy}` : ''}
                        </Text>
                        <Text type="secondary">{run.modelCount}</Text>
                      </Flexbox>
                      {run.error ? <Text type="danger">{run.error}</Text> : null}
                      {run.addedModelIds.length === 0 && run.removedModelIds.length === 0 ? (
                        <Text type="secondary">{t('platform.modelsNoDiff')}</Text>
                      ) : (
                        <Flexbox gap={8}>
                          {run.addedModelIds.length > 0 ? (
                            <Flexbox gap={4}>
                              <Text strong>
                                {t('platform.modelsAdded', { count: run.addedModelIds.length })}
                              </Text>
                              <Flexbox horizontal gap={4} wrap="wrap">
                                {run.addedModelIds.slice(0, 40).map((id) => (
                                  <Tag color="success" key={`a-${run.id}-${id}`}>
                                    {id}
                                  </Tag>
                                ))}
                              </Flexbox>
                            </Flexbox>
                          ) : null}
                          {run.removedModelIds.length > 0 ? (
                            <Flexbox gap={4}>
                              <Text strong>
                                {t('platform.modelsRemoved', { count: run.removedModelIds.length })}
                              </Text>
                              <Flexbox horizontal gap={4} wrap="wrap">
                                {run.removedModelIds.slice(0, 40).map((id) => (
                                  <Tag color="warning" key={`r-${run.id}-${id}`}>
                                    {id}
                                  </Tag>
                                ))}
                              </Flexbox>
                            </Flexbox>
                          ) : null}
                        </Flexbox>
                      )}
                    </Flexbox>
                  </Block>
                ))
              )}
            </Flexbox>
          </Flexbox>
        </Block>
      )}

      {tab === 'trial' && (
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={16}>
            <Text strong>{t('platform.trialTitle')}</Text>
            <Form form={trialForm} layout="vertical" variant="plain">
              <Form.Field label={t('platform.trialEnabled')} name="enabled" valueProp="checked">
                <Switch />
              </Form.Field>
              <div className={aicoPanelStyles.formRow}>
                <Form.Field
                  required
                  label={t('platform.trialDays')}
                  name="durationDays"
                  style={{ minWidth: 160 }}
                >
                  <InputNumber max={90} min={1} style={{ width: '100%' }} />
                </Form.Field>
                <Form.Field
                  label={t('platform.trialMaxRequests')}
                  name="maxRequests"
                  style={{ minWidth: 160 }}
                >
                  <InputNumber {...groupedNumberInputProps} min={1} style={{ width: '100%' }} />
                </Form.Field>
                <Form.Field
                  label={t('platform.trialBudgetUsd')}
                  name="trialBudgetUsd"
                  style={{ minWidth: 160 }}
                >
                  <InputNumber
                    {...groupedNumberInputProps}
                    min={0.01}
                    step={0.1}
                    style={{ width: '100%' }}
                  />
                </Form.Field>
              </div>
              <Form.Field label={t('platform.trialModels')} name="allowedModelIds">
                <TextArea
                  placeholder="glm-5.3-flash, deepseek-v4-flash (empty = all)"
                  rows={2}
                />
              </Form.Field>
              <Button htmlType="submit" loading={busy} type="primary">
                {t('platform.trialSave')}
              </Button>
            </Form>
          </Flexbox>
        </Block>
      )}

      {tab === 'wallets' && (
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox gap={12}>
            <Text strong>{t('platform.b2cTitle')}</Text>
            <div className={aicoPanelStyles.tableScroll}>
              <Table
                dataSource={userWallets || []}
                pagination={{ pageSize: 20 }}
                rowKey="userId"
                scroll={AICO_TABLE_SCROLL}
                columns={[
                  {
                    dataIndex: 'publicCode',
                    title: t('platform.columns.publicId'),
                    render: (v: string | null) => (v ? <Tag>{v}</Tag> : '—'),
                  },
                  {
                    dataIndex: 'email',
                    ellipsis: true,
                    title: t('platform.columns.email'),
                    render: (v: string | null) => v || '—',
                  },
                  {
                    dataIndex: 'username',
                    ellipsis: true,
                    title: t('platform.columns.username'),
                    render: (v: string | null) => v || '—',
                  },
                  {
                    dataIndex: 'userId',
                    ellipsis: true,
                    title: t('platform.columns.userId'),
                    render: (v: string) => v.slice(0, 14),
                  },
                  {
                    dataIndex: 'balanceUsd',
                    title: t('platform.columns.walletUsd'),
                    render: (v: number) => usd(v),
                  },
                  {
                    dataIndex: 'hasManagedKey',
                    title: t('platform.columns.key'),
                    render: (v: boolean) => (v ? '✓' : '—'),
                  },
                  {
                    dataIndex: 'banned',
                    title: t('platform.columns.status'),
                    render: (banned: boolean, row) =>
                      banned ? (
                        <Tag color="error" title={row.banReason || undefined}>
                          {t('platform.userBanned')}
                        </Tag>
                      ) : (
                        <Tag>{t('platform.userActive')}</Tag>
                      ),
                  },
                  {
                    key: 'actions',
                    title: t('platform.columns.actions'),
                    render: (_, row) => (
                      <Flexbox horizontal gap={4}>
                        <Button
                          size="small"
                          onClick={() => {
                            userCreditForm.setValues({
                              email: undefined,
                              userId: row.userId,
                            });
                            setTab('credits');
                          }}
                        >
                          {t('platform.creditUserAction')}
                        </Button>
                        {row.banned ? (
                          <Button
                            size="small"
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await controlPlaneClient.platformAdmin.reactivateUser.mutate({
                                  userId: row.userId,
                                });
                                toast.success(t('platform.reactivateSuccess'));
                                await mutateUserWallets();
                              } catch (err) {
                                toastAicoError(err, t, 'platform.reactivateSuccess');
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            {t('platform.reactivateUser')}
                          </Button>
                        ) : (
                          <Button
                            size="small"
                            onClick={() => {
                              deactivateForm.setValues({ reason: '', userId: row.userId });
                              setTab('credits');
                            }}
                          >
                            {t('platform.deactivateUser')}
                          </Button>
                        )}
                      </Flexbox>
                    ),
                  },
                ]}
              />
            </div>
          </Flexbox>
        </Block>
      )}

      {tab === 'credits' && (
        <Flexbox gap={16}>
          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Text strong>{t('platform.deactivateUser')}</Text>
              <Form form={deactivateForm} layout="vertical" variant="plain">
                <Form.Field required label={t('platform.columns.userId')} name="userId">
                  <Select
                    allowClear
                    showSearch
                    style={{ width: '100%' }}
                    options={(userWallets || []).map((w) => ({
                      label: `${w.email || w.username || w.userId}${w.banned ? ` (${t('platform.userBanned')})` : ''}`,
                      value: w.userId,
                    }))}
                  />
                </Form.Field>
                <Form.Field
                  label={t('platform.deactivateReason')}
                  name="reason"
                  required={t('platform.deactivateReasonRequired')}
                >
                  <TextArea rows={2} />
                </Form.Field>
                <Button danger htmlType="submit" loading={busy}>
                  {t('platform.deactivateUser')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Text strong>{t('platform.manualCredit')}</Text>
              <Text type="secondary">{t('platform.manualCreditHint')}</Text>
              <Form form={creditForm} layout="vertical" variant="plain">
                <Form.Field required label={t('platform.orgId')} name="orgId">
                  <Select
                    style={{ width: '100%' }}
                    options={(data?.items || []).map((o) => ({
                      label: `${o.name}${o.publicCode ? ` · ${o.publicCode}` : ''}`,
                      value: o.id,
                    }))}
                  />
                </Form.Field>
                <FxTopupFields
                  allowUsd
                  chargeField={creditChargeField}
                  form={creditForm}
                  fxRate={fx?.tomanPerUsd}
                  fxSource={fx?.source}
                  piPerUsd={fx?.piPerUsd}
                  tomanLabelKey="platform.amountToman"
                  tomanMin={1}
                  usdLabelKey="platform.amountUsd"
                  onChargeFieldChange={setCreditChargeField}
                />
                <Form.Field
                  required
                  label={t('platform.description')}
                  name="description"
                  validate={(value?: string) => {
                    if (!value || !value.trim()) return t('platform.description');
                  }}
                >
                  <ManualReasonInput kind="credit" />
                </Form.Field>
                <Button htmlType="submit" loading={busy} type="primary">
                  {t('platform.creditSubmit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <Block className={aicoPanelStyles.section} variant="outlined">
            <Flexbox gap={16}>
              <Text strong>{t('platform.manualUserCredit')}</Text>
              <Text type="secondary">{t('platform.manualUserCreditHint')}</Text>
              <Form form={userCreditForm} layout="vertical" variant="plain">
                <div className={aicoPanelStyles.formRow}>
                  <Form.Field
                    label={t('platform.userEmail')}
                    name="email"
                    style={{ flex: 1, minWidth: 220 }}
                    validate={(value?: string) => {
                      if (value && !EMAIL_REGEX.test(value.trim())) {
                        return t('platform.userEmail');
                      }
                    }}
                  >
                    <Input placeholder={t('platform.userEmailPlaceholder')} />
                  </Form.Field>
                  <Form.Field
                    label={t('platform.userId')}
                    name="userId"
                    style={{ flex: 1, minWidth: 200 }}
                  >
                    <Select
                      allowClear
                      showSearch
                      placeholder={t('platform.userIdPlaceholder')}
                      style={{ width: '100%' }}
                      options={(userWallets || []).map((w) => ({
                        label: `${w.email || w.username || (w.publicCode ? `${w.publicCode} · ` : '') + w.userId.slice(0, 14)} · ${usd(w.balanceUsd)}`,
                        value: w.userId,
                      }))}
                    />
                  </Form.Field>
                </div>
                <FxTopupFields
                  allowUsd
                  chargeField={userCreditChargeField}
                  form={userCreditForm}
                  fxRate={fx?.tomanPerUsd}
                  fxSource={fx?.source}
                  piPerUsd={fx?.piPerUsd}
                  tomanLabelKey="platform.amountToman"
                  tomanMin={1}
                  usdLabelKey="platform.amountUsd"
                  onChargeFieldChange={setUserCreditChargeField}
                />
                <Form.Field
                  required
                  label={t('platform.description')}
                  name="description"
                  validate={(value?: string) => {
                    if (!value || !value.trim()) return t('platform.description');
                  }}
                >
                  <ManualReasonInput kind="credit" />
                </Form.Field>
                <Button htmlType="submit" loading={busy} type="primary">
                  {t('platform.userCreditSubmit')}
                </Button>
              </Form>
            </Flexbox>
          </Block>

          <UserDebitSection
            wallets={userWallets || []}
            onChanged={() => Promise.all([mutateUserWallets(), mutateFinancials()])}
          />
        </Flexbox>
      )}
    </Flexbox>
  );
};

export default PlatformAdminPanel;
