'use client';

import { inspectorTextStyles } from '@lobechat/shared-tool-ui/styles';
import type { BuiltinInspectorProps } from '@lobechat/types';
import { useTranslation } from 'react-i18next';

export default function ShowSettingsInspector({ apiName }: BuiltinInspectorProps) {
  const { t } = useTranslation('plugin');

  return (
    <span className={inspectorTextStyles.root}>
      {apiName === 'showWorkspaceActions'
        ? t('builtins.lobe-user-interaction.apiName.showWorkspaceActions')
        : t('builtins.lobe-user-interaction.apiName.showSettings')}
    </span>
  );
}
