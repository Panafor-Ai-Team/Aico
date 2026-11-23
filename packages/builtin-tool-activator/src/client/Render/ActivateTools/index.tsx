'use client';

import { type BuiltinRenderProps } from '@lobechat/types';
import { Avatar, Flexbox, Tag } from '@lobehub/ui';
import { createStaticStyles } from 'antd-style';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { ActivateToolsParams, ActivateToolsState } from '../../../types';
import { getActivateToolsDisplay } from '../../activateToolsDisplay';

const styles = createStaticStyles(({ css, cssVar }) => ({
  card: css`
    overflow: hidden;

    width: 100%;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;

    background: ${cssVar.colorBgContainer};
  `,
  reason: css`
    padding-block: 8px;
    padding-inline: 12px;
    font-size: 14px;
  `,
  tools: css`
    padding-block: 8px;
    padding-inline: 12px;
    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
}));

/**
 * Tool calls name internal identifiers in their arguments (`lobe-image-generation`).
 * Render the activated tools by their localized titles instead, same as the inspector;
 * the raw arguments stay available through the chat's "view arguments" toggle.
 */
const ActivateTools = memo<BuiltinRenderProps<ActivateToolsParams, ActivateToolsState>>(
  ({ args, pluginState }) => {
    const { t } = useTranslation('plugin');
    const { notFoundNames, visibleTools } = getActivateToolsDisplay(
      args?.identifiers,
      pluginState,
      t,
    );

    if (!args?.reason && visibleTools.length === 0 && notFoundNames.length === 0) return null;

    return (
      <div className={styles.card}>
        {args?.reason && <div className={styles.reason}>{args.reason}</div>}
        {(visibleTools.length > 0 || notFoundNames.length > 0) && (
          <Flexbox horizontal className={styles.tools} gap={6} style={{ flexWrap: 'wrap' }}>
            {visibleTools.map((tool) => (
              <Tag
                key={tool.identifier}
                style={{ margin: 0 }}
                icon={
                  tool.avatar ? (
                    <Avatar avatar={tool.avatar} size={14} title={tool.name} />
                  ) : undefined
                }
              >
                {tool.name}
              </Tag>
            ))}
            {notFoundNames.length > 0 && (
              <Tag color={'warning'} style={{ margin: 0 }}>
                {t('builtins.lobe-activator.inspector.activateTools.notFoundCount', {
                  count: notFoundNames.length,
                })}
              </Tag>
            )}
          </Flexbox>
        )}
      </div>
    );
  },
);

ActivateTools.displayName = 'ActivateToolsRender';

export default ActivateTools;
