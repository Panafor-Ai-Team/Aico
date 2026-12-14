'use client';

// @lobehub/editor/react re-exports the whole editor runtime (lexical, yjs,
// fuse) and rolldown does not shake it down to the provider, so take the
// provider-only entry to keep that runtime off the first screen.
import { EditorProvider } from '@lobehub/editor/react/EditorProvider';
import { type PropsWithChildren } from 'react';
import { memo, useMemo } from 'react';

import { useEditorLocalization } from './useEditorLocalization';

const Editor = memo<PropsWithChildren>(({ children }) => {
  const localization = useEditorLocalization();

  const config = useMemo(
    () => ({
      locale: localization,
    }),
    [localization],
  );

  return <EditorProvider config={config}>{children}</EditorProvider>;
});

Editor.displayName = 'Editor';

export default Editor;
