'use client';

import type { BuiltinRenderProps } from '@lobechat/types';
import { Flexbox, Tag, Text } from '@lobehub/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { UpdateIdentityMemoryParams, UpdateIdentityMemoryState } from '../../../types';
import { getUpdateIdentityViewModel, IdentityMemoryCard } from '../../components';

const CHANGED_FIELD_I18N_MAP: Record<string, string> = {
  Category: 'card.field.category',
  Confidence: 'card.field.confidence',
  Date: 'card.field.date',
  Description: 'card.field.description',
  Details: 'card.field.details',
  Evidence: 'card.field.evidence',
  Labels: 'card.field.labels',
  Relationship: 'card.field.relationship',
  Role: 'card.field.role',
  Summary: 'card.field.summary',
  Tags: 'card.field.tags',
  Title: 'card.field.title',
  Type: 'card.field.type',
};

const MERGE_STRATEGY_I18N_MAP: Record<string, string> = {
  merge: 'card.mergeStrategy.merge',
  replace: 'card.mergeStrategy.replace',
};

const UpdateIdentityMemoryRender = memo<
  BuiltinRenderProps<UpdateIdentityMemoryParams, UpdateIdentityMemoryState>
>(({ args }) => {
  const { t } = useTranslation('memory');
  const { changedFields, identity, isEmpty, mergeStrategy } = getUpdateIdentityViewModel(args);

  if (isEmpty) return null;

  const mergeStrategyKey = mergeStrategy ? MERGE_STRATEGY_I18N_MAP[mergeStrategy] : undefined;
  const mergeStrategyLabel =
    mergeStrategy && mergeStrategyKey
      ? t(mergeStrategyKey as any, { defaultValue: mergeStrategy })
      : mergeStrategy;

  return (
    <Flexbox gap={8}>
      {/* An update only sends the fields it writes, so naming them is the whole story */}
      {changedFields.length > 0 && (
        <Flexbox horizontal align={'center'} gap={8} wrap={'wrap'}>
          <Text fontSize={12} type={'secondary'}>
            {t('card.updated')}
          </Text>
          {changedFields.map((field) => {
            const fieldKey = CHANGED_FIELD_I18N_MAP[field];
            return (
              <Tag key={field} size={'small'}>
                {fieldKey ? t(fieldKey as any, { defaultValue: field }) : field}
              </Tag>
            );
          })}
          {mergeStrategyLabel && (
            <Text fontSize={12} type={'secondary'}>
              · {mergeStrategyLabel}
            </Text>
          )}
        </Flexbox>
      )}
      <IdentityMemoryCard data={identity} fallbackTitle={t('card.updatedIdentity')} />
    </Flexbox>
  );
});

UpdateIdentityMemoryRender.displayName = 'UpdateIdentityMemoryRender';

export default UpdateIdentityMemoryRender;
