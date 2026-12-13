'use client';

import type { BuiltinRenderProps } from '@lobechat/types';
import { Flexbox } from '@lobehub/ui';
import { CheckCircle, XCircle } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { ImportSkillParams, ImportSkillState } from '../../../types';

const ImportSkill = memo<BuiltinRenderProps<ImportSkillParams, ImportSkillState>>(
  ({ pluginState, content }) => {
    const { t } = useTranslation('chat');
    const { name, status, success } = pluginState || {};

    if (success === undefined) return null;

    if (!success) {
      return (
        <Flexbox horizontal align={'center'} gap={8} style={{ fontSize: 13 }}>
          <XCircle size={14} style={{ color: 'var(--lobe-error-6)' }} />
          <span style={{ fontWeight: 500 }}>
            {t('skillStore.importSkill.failed')}
            {content && (
              <>
                :{' '}
                <code
                  style={{
                    background: 'var(--lobe-fill-tertiary)',
                    borderRadius: 4,
                    color: 'var(--lobe-text)',
                    fontSize: 12,
                    padding: '2px 6px',
                  }}
                >
                  {content}
                </code>
              </>
            )}
          </span>
        </Flexbox>
      );
    }

    const statusLabel =
      status === 'created'
        ? t('skillStore.importSkill.imported')
        : status === 'updated'
          ? t('skillStore.importSkill.updated')
          : t('skillStore.importSkill.alreadyUpToDate');

    return (
      <Flexbox horizontal align={'center'} gap={8} style={{ fontSize: 13 }}>
        <CheckCircle size={14} style={{ color: 'var(--lobe-success-6)' }} />
        <span style={{ fontWeight: 500 }}>
          {statusLabel}:{' '}
          <code
            style={{
              background: 'var(--lobe-fill-tertiary)',
              borderRadius: 4,
              color: 'var(--lobe-text)',
              fontSize: 12,
              padding: '2px 6px',
            }}
          >
            {name}
          </code>
        </span>
      </Flexbox>
    );
  },
);

export default ImportSkill;
