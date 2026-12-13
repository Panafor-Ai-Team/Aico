import type { BuiltinRenderProps } from '@lobechat/types';
import { Flexbox, Tag } from '@lobehub/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { GetAvailableModelsParams, GetAvailableModelsState } from '../../types';

const GetAvailableModels = memo<
  BuiltinRenderProps<GetAvailableModelsParams, GetAvailableModelsState>
>(({ pluginState }) => {
  const { t } = useTranslation('chat');
  const { providers } = pluginState || {};

  if (!providers || providers.length === 0) {
    return (
      <Flexbox style={{ color: 'var(--lobe-text-secondary)', fontSize: 13 }}>
        {t('agentBuilder.availableModels.empty')}
      </Flexbox>
    );
  }

  return (
    <Flexbox gap={12} style={{ fontSize: 13 }}>
      {providers.map((provider) => (
        <Flexbox gap={8} key={provider.id}>
          <Flexbox horizontal align="center" gap={8}>
            <span style={{ fontWeight: 600 }}>{provider.name}</span>
            <Tag color="blue" style={{ margin: 0 }}>
              {t('agentBuilder.availableModels.count', { count: provider.models.length })}
            </Tag>
          </Flexbox>
          <Flexbox
            gap={4}
            style={{
              background: 'var(--lobe-fill-tertiary)',
              borderRadius: 6,
              maxHeight: 200,
              overflow: 'auto',
              padding: 8,
            }}
          >
            {provider.models.map((model) => (
              <Flexbox horizontal align="center" gap={8} key={model.id} style={{ fontSize: 12 }}>
                <code style={{ color: 'var(--lobe-text)' }}>{model.id}</code>
                {model.abilities?.vision && (
                  <Tag color="purple" style={{ fontSize: 10, margin: 0 }}>
                    {t('agentBuilder.availableModels.vision')}
                  </Tag>
                )}
                {model.abilities?.functionCall && (
                  <Tag color="green" style={{ fontSize: 10, margin: 0 }}>
                    {t('agentBuilder.availableModels.tools')}
                  </Tag>
                )}
                {model.abilities?.reasoning && (
                  <Tag color="orange" style={{ fontSize: 10, margin: 0 }}>
                    {t('agentBuilder.availableModels.reasoning')}
                  </Tag>
                )}
              </Flexbox>
            ))}
          </Flexbox>
        </Flexbox>
      ))}
    </Flexbox>
  );
});

export default GetAvailableModels;
