'use client';

import type { BuiltinInterventionProps } from '@lobechat/types';
import { Flexbox, Highlighter, Text } from '@lobehub/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

interface ExecuteCodeParams {
  code: string;
  language?: 'javascript' | 'python' | 'typescript';
}

const languageDisplayNames: Record<string, string> = {
  javascript: 'JavaScript',
  python: 'Python',
  typescript: 'TypeScript',
};

const ExecuteCode = memo<BuiltinInterventionProps<ExecuteCodeParams>>(({ args }) => {
  const { t } = useTranslation('chat');
  const { code, language = 'python' } = args;
  const displayLanguage = languageDisplayNames[language] || language;

  return (
    <Flexbox gap={8}>
      <Flexbox horizontal justify={'space-between'}>
        <Text>{t('cloudSandbox.executeCode')}</Text>
        <Text style={{ fontSize: 12 }} type={'secondary'}>
          {displayLanguage}
        </Text>
      </Flexbox>
      {code && (
        <Highlighter
          wrap
          language={language}
          showLanguage={false}
          style={{ padding: '4px 8px' }}
          variant={'outlined'}
        >
          {code}
        </Highlighter>
      )}
    </Flexbox>
  );
});

export default ExecuteCode;
