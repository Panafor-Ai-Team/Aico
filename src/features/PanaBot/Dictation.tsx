import { Text } from '@lobehub/ui';
import { Button } from '@lobehub/ui/base-ui';
import { useTranslation } from 'react-i18next';

import { type DictationProps, useNativeDictation } from './useNativeDictation';

export default function Dictation(props: DictationProps) {
  const { t } = useTranslation('panabot');
  const { capability, canRecord, chooseModel, error, phase, toggle } = useNativeDictation(props);
  if (!capability) return null;
  if (!capability.engine)
    return (
      <Text fontSize={12} type="secondary">
        {t('dictation.engineMissing')}
      </Text>
    );
  if (!capability.model)
    return (
      <>
        <Button disabled={props.disabled || phase !== 'idle'} onClick={() => void chooseModel()}>
          {t('dictation.chooseModel')}
        </Button>
        {error && (
          <Text role="alert" type="danger">
            {t(error)}
          </Text>
        )}
      </>
    );
  if (!canRecord)
    return (
      <Text fontSize={12} type="secondary">
        {t('dictation.unavailable')}
      </Text>
    );
  return (
    <>
      <Button
        aria-pressed={phase === 'recording'}
        disabled={props.disabled || phase === 'opening' || phase === 'transcribing'}
        onClick={toggle}
      >
        {t(phase === 'recording' ? 'dictation.stop' : 'dictation.start')}
      </Button>
      {phase === 'transcribing' && <Text role="status">{t('dictation.processing')}</Text>}
      {error && (
        <Text role="alert" type="danger">
          {t(error)}
        </Text>
      )}
    </>
  );
}
