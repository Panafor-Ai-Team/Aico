'use client';

import type { BuiltinRenderProps } from '@lobechat/types';
import { Flexbox, Tag, Text } from '@lobehub/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { UpdateIdentityMemoryParams, UpdateIdentityMemoryState } from '../../../types';
import { getUpdateIdentityViewModel, IdentityMemoryCard } from '../../components';

const CHANGED_FIELD_I18N_MAP = {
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
} as const;

const MERGE_STRATEGY_I18N_MAP = {
  merge: 'card.mergeStrategy.merge',
  replace: 'card.mergeStrategy.replace',
} as const;

const UpdateIdentityMemoryRender = memo<
  BuiltinRenderProps<UpdateIdentityMemoryParams, UpdateIdentityMemoryState>
>(({ args }) => {
  const { t } = useTranslation('memory');
  const { changedFields, identity, isEmpty, mergeStrategy } = getUpdateIdentityViewModel(args);

  if (isEmpty) return null;

  const mergeStrategyLabel =
    mergeStrategy && Object.hasOwn(MERGE_STRATEGY_I18N_MAP, mergeStrategy)
      ? t(MERGE_STRATEGY_I18N_MAP[mergeStrategy as keyof typeof MERGE_STRATEGY_I18N_MAP], {
          defaultValue: mergeStrategy,
        })
      : mergeStrategy;

  return (
    <Flexbox gap={8}>
      {/* An update only sends the fields it writes, so naming them is the whole story */}
      {changedFields.length > 0 && (
        <Flexbox horizontal align={'center'} gap={8} wrap={'wrap'}>
          <Text fontSize={12} type={'secondary'}>
            {t('card.updated')}
          </Text>
          {changedFields.map((field) => (
            <Tag key={field} size={'small'}>
              {Object.hasOwn(CHANGED_FIELD_I18N_MAP, field)
                ? t(CHANGED_FIELD_I18N_MAP[field as keyof typeof CHANGED_FIELD_I18N_MAP], {
                    defaultValue: field,
                  })
                : field}
            </Tag>
          ))}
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
