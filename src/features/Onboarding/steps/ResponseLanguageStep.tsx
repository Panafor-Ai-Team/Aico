'use client';

import { SendButton } from '@lobehub/editor/react';
import { Button, cssVar, Flexbox, Select, Text } from '@lobehub/ui';
import { Undo2Icon } from 'lucide-react';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type Locales, visibleLocaleOptions } from '@/locales/resources';
import { useGlobalStore } from '@/store/global';
import { globalGeneralSelectors } from '@/store/global/selectors';
import { useUserStore } from '@/store/user';
import { preloadLang } from '@/utils/client/preloadLang';

import LobeMessage from '../components/LobeMessage';

interface ResponseLanguageStepProps {
  onBack: () => void;
  onNext: () => Promise<void> | void;
}

const resolveInitialUiLocale = (currentLanguage: string): Locales => {
  const exact = visibleLocaleOptions.find((opt) => opt.value === currentLanguage);
  if (exact) return exact.value;
  const prefix = visibleLocaleOptions.find((opt) =>
    currentLanguage.toLowerCase().startsWith(opt.value.slice(0, 2).toLowerCase()),
  );
  return prefix?.value ?? visibleLocaleOptions[0].value;
};

const ResponseLanguageStep = memo<ResponseLanguageStepProps>(({ onBack, onNext }) => {
  const { t } = useTranslation(['onboarding', 'common']);
  const setSettings = useUserStore((s) => s.setSettings);
  const [currentLanguage, switchLocale] = useGlobalStore((s) => [
    globalGeneralSelectors.currentLanguage(s),
    s.switchLocale,
  ]);

  const [value, setValue] = useState<Locales>(() => resolveInitialUiLocale(currentLanguage));
  const [isNavigating, setIsNavigating] = useState(false);
  const [hasError, setHasError] = useState(false);
  const isNavigatingRef = useRef(false);

  const handleLanguageChange = useCallback(
    (nextLocale: Locales) => {
      setValue(nextLocale);
      preloadLang(nextLocale);
      switchLocale(nextLocale);
    },
    [switchLocale],
  );

  const handleNext = useCallback(async () => {
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setIsNavigating(true);
    setHasError(false);
    try {
      // Persist the chosen app UI language while keeping AI reply language as
      // auto-match (''), which also satisfies the shared-prefix `commonStepsCompleted` gate.
      switchLocale(value);
      await setSettings({ general: { responseLanguage: '' } });
      await onNext();
    } catch {
      setHasError(true);
      isNavigatingRef.current = false;
      setIsNavigating(false);
    }
  }, [value, switchLocale, setSettings, onNext]);

  const handleBack = useCallback(() => {
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setIsNavigating(true);
    onBack();
  }, [onBack]);

  const sentences = useMemo(
    () => [
      t('responseLanguage.appTitle'),
      t('responseLanguage.appTitle2'),
      t('responseLanguage.appTitle3'),
    ],
    [t],
  );

  return (
    <Flexbox gap={16}>
      <LobeMessage sentences={sentences} />
      <Flexbox horizontal align={'center'} gap={12}>
        <Select
          size={'large'}
          value={value}
          optionRender={(item) => (
            <Flexbox
              gap={2}
              key={item.value}
              onMouseEnter={() => preloadLang(item.value as Locales)}
            >
              <Text weight={500}>{item.label}</Text>
              <Text fontSize={12} type={'secondary'}>
                {t(`lang.${item.value}` as any, { ns: 'common' })}
              </Text>
            </Flexbox>
          )}
          options={visibleLocaleOptions}
          style={{
            fontSize: 18,
            fontWeight: 600,
            width: '100%',
          }}
          onChange={(next) => handleLanguageChange(next as Locales)}
        />
        <SendButton
          disabled={isNavigating}
          type={'primary'}
          style={{
            zoom: 1.5,
          }}
          onClick={handleNext}
        />
      </Flexbox>
      <Text style={{ fontSize: 12 }} type={'secondary'}>
        {t('responseLanguage.appLanguageHint')}
      </Text>
      {hasError && (
        <Text style={{ color: cssVar.colorError, fontSize: 12 }}>
          {t('responseLanguage.saveFailed')}
        </Text>
      )}
      <Flexbox horizontal justify={'flex-start'} style={{ marginTop: 32 }}>
        <Button
          disabled={isNavigating}
          icon={Undo2Icon}
          variant={'ghost'}
          style={{
            color: cssVar.colorTextDescription,
          }}
          onClick={handleBack}
        >
          {t('back')}
        </Button>
      </Flexbox>
    </Flexbox>
  );
});

ResponseLanguageStep.displayName = 'ResponseLanguageStep';

export default ResponseLanguageStep;
