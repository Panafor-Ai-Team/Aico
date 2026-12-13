import type { EditLocalFileState } from '@lobechat/builtin-tool-local-system';
import type { BuiltinRenderProps } from '@lobechat/types';
import { Alert, Flexbox, PatchDiff, Skeleton } from '@lobehub/ui';
import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';

const EditLocalFile = memo<BuiltinRenderProps<any, EditLocalFileState>>(
  ({ args, pluginState, pluginError }) => {
    const { t } = useTranslation('chat');
    if (!args) return <Skeleton.Text rows={4} />;

    // Support both IPC format (file_path) and ComputerRuntime format (path)
    const filePath = args.file_path || args.path || '';

    return (
      <Flexbox gap={12}>
        {pluginError ? (
          <Alert
            showIcon
            description={pluginError.message || t('localSystem.unknownError')}
            title={t('localSystem.editFailed')}
            type="error"
          />
        ) : pluginState?.diffText ? (
          <PatchDiff
            fileName={filePath}
            patch={pluginState.diffText}
            showHeader={false}
            variant="borderless"
            viewMode="unified"
          />
        ) : null}
      </Flexbox>
    );
  },
);

EditLocalFile.displayName = 'EditLocalFile';

export default EditLocalFile;
