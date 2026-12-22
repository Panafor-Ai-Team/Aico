'use client';

import {
  Button,
  createStaticStyles,
  cssVar,
  Flexbox,
  SearchBar,
  Select,
  Switch,
  Tabs,
  Text,
} from '@lobehub/ui';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { BrandedModelIcon } from '@/components/Branding/BrandedModelIcon';
import { formatBrandedModelId } from '@/components/Branding/brandedModelId';
import { useCvcTokensPerUsd } from '@/features/AicoBilling/useCvcTokensPerUsd';
import { aicoPanelStyles } from '@/features/AicoPanels';
import type { CreditUnit } from '@/features/OrgWorkspace/policy';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { aiModelService } from '@/services/aiModel';

import { revalidateTeamModelAccess } from './teamModelAccessSync';
import {
  buildTeamModelTabs,
  collectEnableAllModelIds,
  getTeamCatalog,
  getTeamModelCost,
  isAlwaysOnTeamModel,
} from './teamModelTabs';
import { usePreservedListScroll } from './usePreservedListScroll';

export type { TeamCatalogModel } from './teamModelTabs';

type Team = { id: string; modelIds: string[]; name: string };

const styles = createStaticStyles(({ css }) => ({
  empty: css`
    padding-block: 24px;
    color: ${cssVar.colorTextTertiary};
    text-align: center;
  `,
  count: css`
    margin-inline-start: 6px;
    font-size: 12px;
    color: ${cssVar.colorTextTertiary};
  `,
  list: css`
    overflow: auto;
    max-height: min(60vh, 520px);
  `,
  row: css`
    gap: 12px;
    align-items: center;

    padding-block: 8px;
    padding-inline: 8px;
    border-radius: ${cssVar.borderRadius}px;

    &:hover {
      background: ${cssVar.colorFillTertiary};
    }
  `,
}));

/**
 * One switch per catalog model for the chosen team, saved on flip — the same
 * interaction as the site's model switches. On means the team may use the
 * model on the org wallet; off means it may not.
 */
export const TeamModelsForm = ({
  onSaved,
  orgId,
  readOnly,
  teams,
  unit,
}: {
  onSaved: () => Promise<unknown>;
  orgId: string;
  readOnly: boolean;
  teams: Team[];
  unit: CreditUnit;
}) => {
  const { t, i18n } = useTranslation('aico');
  // Re-render once the server's CVC rate is known; costs below are formatted at it.
  useCvcTokensPerUsd();
  const [teamId, setTeamId] = useState<string | undefined>(teams[0]?.id);
  const [enabledIds, setEnabledIds] = useState<Set<string>>(() => new Set());
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [keyword, setKeyword] = useState('');
  const [activeType, setActiveType] = useState<string>();
  const [enablingAll, setEnablingAll] = useState(false);

  const { data, error, isLoading } = useClientDataSWR('aico-org-cvc-model-catalog', () =>
    getTeamCatalog(aiModelService.getAiProviderModelList),
  );
  const models = useMemo(() => (error || isLoading ? [] : (data ?? [])), [data, error, isLoading]);
  const team = teams.find((item) => item.id === teamId);

  useEffect(() => {
    if (!teamId && teams[0]) setTeamId(teams[0].id);
  }, [teamId, teams]);

  // Follow the server whenever the team or its saved rules change.
  useEffect(() => {
    setEnabledIds(new Set(team?.modelIds ?? []));
  }, [team?.id, team?.modelIds]);

  // Embeddings are locked rows and count towards the catalog total.
  const alwaysOnIds = useMemo(
    () => new Set(models.filter(isAlwaysOnTeamModel).map((model) => model.id)),
    [models],
  );

  const tabs = useMemo(
    () =>
      buildTeamModelTabs(models, (modelId) => alwaysOnIds.has(modelId) || enabledIds.has(modelId)),
    [alwaysOnIds, enabledIds, models],
  );
  const currentType = tabs.some((tab) => tab.type === activeType) ? activeType : tabs[0]?.type;
  // Enabling a model reorders its row to the top — the viewport must stay put.
  const { listRef, onListScroll } = usePreservedListScroll(
    `${teamId ?? ''}|${currentType ?? ''}|${keyword}`,
  );

  const visibleModels = useMemo(() => {
    const items = tabs.find((tab) => tab.type === currentType)?.items ?? [];
    const q = keyword.trim().toLowerCase();
    if (!q) return items;
    return items.filter((model) =>
      [model.displayName || '', model.id, formatBrandedModelId(model.id)].some((value) =>
        value.toLowerCase().includes(q),
      ),
    );
  }, [currentType, keyword, tabs]);

  const isOn = (modelId: string) => alwaysOnIds.has(modelId) || enabledIds.has(modelId);

  const grantableIds = useMemo(() => collectEnableAllModelIds(tabs), [tabs]);
  const canEnableAll =
    !readOnly && !!team && !enablingAll && pendingIds.size === 0 && grantableIds.length > 0;

  // One-click sync with the catalog: replaces the team allow-list with every
  // grantable model. Always-on infra never becomes a rule row.
  const enableAll = async () => {
    if (!teamId || !canEnableAll) return;
    setEnablingAll(true);
    try {
      await lambdaClient.organization.setTeamModels.mutate({
        modelIds: grantableIds,
        orgId,
        teamId,
      });
      // Same-browser sessions (including the admin's own chat) must see the
      // new grants at once — not after the focus throttle or poll interval.
      revalidateTeamModelAccess(orgId);
      await onSaved();
    } catch (err) {
      toastAicoError(err, t, 'org.teamModelFailed');
    } finally {
      setEnablingAll(false);
    }
  };

  const toggle = async (modelId: string, enabled: boolean) => {
    if (!teamId || enablingAll) return;
    const update = (on: boolean) =>
      setEnabledIds((prev) => {
        const next = new Set(prev);
        if (on) next.add(modelId);
        else next.delete(modelId);
        return next;
      });

    update(enabled);
    setPendingIds((prev) => new Set(prev).add(modelId));
    try {
      await lambdaClient.organization.setTeamModelEnabled.mutate({
        enabled,
        modelId,
        orgId,
        teamId,
      });
      // A revocation must drop the model from every mounted selector at once.
      revalidateTeamModelAccess(orgId);
      await onSaved();
    } catch (err) {
      update(!enabled);
      toastAicoError(err, t, 'org.teamModelFailed');
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(modelId);
        return next;
      });
    }
  };

  return (
    <Flexbox gap={12}>
      <Flexbox gap={4}>
        <Text strong>{t('org.team')}</Text>
        <Select
          options={teams.map((item) => ({ label: item.name, value: item.id }))}
          style={{ width: '100%' }}
          value={teamId}
          onChange={(value) => setTeamId(value as string)}
        />
      </Flexbox>
      <Text type="secondary">{t('org.teamModelsHint')}</Text>
      <Text type="secondary">
        {t(unit === 'usd' ? 'org.teamModelsCostHintUsd' : 'org.teamModelsCostHint')}
      </Text>
      <Flexbox horizontal align="center" gap={8}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <SearchBar
            allowClear
            placeholder={t('org.teamModelsSearch')}
            value={keyword}
            variant="filled"
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
        <Button disabled={!canEnableAll} loading={enablingAll} onClick={() => void enableAll()}>
          {t('org.teamModelsEnableAll')}
        </Button>
      </Flexbox>
      {tabs.length > 1 && (
        <div className={aicoPanelStyles.tabs}>
          <Tabs
            activeKey={currentType}
            items={tabs.map(({ items, type }) => ({
              key: type,
              label: (
                <>
                  {t(`org.teamModelsType.${type}`, type)}
                  <span className={styles.count}>
                    {items.filter((model) => isOn(model.id)).length}/{items.length}
                  </span>
                </>
              ),
            }))}
            onChange={setActiveType}
          />
        </div>
      )}
      <Flexbox className={styles.list} ref={listRef} onScroll={onListScroll}>
        {visibleModels.length === 0 ? (
          <div className={styles.empty}>
            {isLoading
              ? t('org.loading')
              : error
                ? t('platform.loadErrorTitle')
                : t('org.teamModelsEmpty')}
          </div>
        ) : (
          visibleModels.map((model) => {
            const isAlwaysOn = isAlwaysOnTeamModel(model);
            const cost = isAlwaysOn ? null : getTeamModelCost(model, i18n.language, unit);
            const costLabel = !cost
              ? null
              : cost.kind === 'chat-single'
                ? cost.coefficient
                : cost.kind === 'chat-split'
                  ? `↑${cost.input} ↓${cost.output}`
                  : 'usdAmount' in cost
                    ? t(
                        cost.kind === 'per-image'
                          ? 'org.teamModelCostPerImageUsd'
                          : 'org.teamModelCostPerVideoUsd',
                        { amount: cost.usdAmount },
                      )
                    : t(
                        cost.kind === 'per-image'
                          ? 'org.teamModelCostPerImage'
                          : 'org.teamModelCostPerVideo',
                        { amount: cost.piAmount },
                      );
            const subtitle = isAlwaysOn
              ? t('org.teamModelAutoAlwaysOn')
              : costLabel
                ? `${formatBrandedModelId(model.id)} · ${costLabel}`
                : formatBrandedModelId(model.id);
            return (
              <Flexbox horizontal className={styles.row} justify="space-between" key={model.id}>
                <Flexbox horizontal align="center" gap={10} style={{ minWidth: 0 }}>
                  <BrandedModelIcon model={model.id} size={24} />
                  <Flexbox style={{ minWidth: 0 }}>
                    <Text ellipsis>{model.displayName || model.id}</Text>
                    {/* Keep model IDs and coefficients left-to-right in Persian. */}
                    <Text ellipsis fontSize={12} type="secondary">
                      {isAlwaysOn ? (
                        subtitle
                      ) : (
                        <>
                          <bdi>{formatBrandedModelId(model.id)}</bdi>
                          {costLabel ? (
                            <>
                              {' · '}
                              <bdi
                                dir={
                                  cost?.kind === 'chat-single' || cost?.kind === 'chat-split'
                                    ? 'ltr'
                                    : 'auto'
                                }
                              >
                                {costLabel}
                              </bdi>
                            </>
                          ) : null}
                        </>
                      )}
                    </Text>
                  </Flexbox>
                </Flexbox>
                <Switch
                  checked={isOn(model.id)}
                  disabled={readOnly || isAlwaysOn || !teamId || enablingAll}
                  loading={pendingIds.has(model.id)}
                  size="small"
                  onChange={(checked) => void toggle(model.id, checked)}
                />
              </Flexbox>
            );
          })
        )}
      </Flexbox>
    </Flexbox>
  );
};
