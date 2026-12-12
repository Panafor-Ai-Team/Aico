'use client';

import { getLocalizedBrandingInboxName, getLocalizedBrandingName } from '@lobechat/business-const';
import { type IconProps } from '@lobehub/ui';
import {
  Block,
  Button,
  createStaticStyles,
  cssVar,
  Flexbox,
  Icon,
  Steps,
  Switch,
  Text,
} from '@lobehub/ui';
import { BrainIcon, HeartHandshakeIcon, PencilRulerIcon, ShieldCheck } from 'lucide-react';
import { memo, useCallback, useId, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { ProductLogo } from '@/components/Branding';
import ScriptAwareTypewriter from '@/components/ScriptAwareTypewriter';
import { PRIVACY_URL, TERMS_URL } from '@/const/url';
import { useUserStore } from '@/store/user';
import { userGeneralSettingsSelectors } from '@/store/user/selectors';

// `&&` outranks base-ui's own vertical connector rule so the rail centres under the 32px icons.
const styles = createStaticStyles(({ css }) => ({
  steps: css`
    && > li > span[aria-hidden] {
      inset-block-start: 36px;
      inset-inline-start: 16px;
    }
  `,
}));

interface TelemetryStepProps {
  onNext: () => void;
}

const TelemetryStep = memo<TelemetryStepProps>(({ onNext }) => {
  const { t, i18n } = useTranslation('onboarding');
  const brandName = getLocalizedBrandingName(i18n.language);
  const brandInboxName = getLocalizedBrandingInboxName(i18n.language);
  const switchId = useId();
  const savedTelemetry = useUserStore(userGeneralSettingsSelectors.telemetry);
  const [telemetryEnabled, setTelemetryEnabled] = useState(savedTelemetry);
  const [saveFailed, setSaveFailed] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);
  const isNavigatingRef = useRef(false);
  const updateGeneralConfig = useUserStore((s) => s.updateGeneralConfig);

  const handleChoice = async () => {
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setIsNavigating(true);
    setSaveFailed(false);
    try {
      await updateGeneralConfig({ telemetry: telemetryEnabled });
    } catch {
      isNavigatingRef.current = false;
      setIsNavigating(false);
      setSaveFailed(true);
      return;
    }
    onNext();
  };

  // eslint-disable-next-line @eslint-react/no-nested-component-definitions
  const IconAvatar = useCallback(({ icon }: { icon: IconProps['icon'] }) => {
    return (
      <Block
        shadow
        align="center"
        height={32}
        justify="center"
        padding={4}
        variant="outlined"
        width={32}
      >
        <Icon color={cssVar.colorTextDescription} icon={icon} size={16} />
      </Block>
    );
  }, []);

  return (
    <Flexbox gap={16}>
      <ProductLogo size={64} />
      <Flexbox style={{ marginBottom: 16 }}>
        <Text as={'h1'} fontSize={28} weight={'bold'}>
          <ScriptAwareTypewriter
            deletePauseDuration={1000}
            deletingSpeed={32}
            fontSize={28}
            pauseDuration={16_000}
            typingSpeed={64}
            sentences={[
              t('telemetry.title', { name: brandInboxName }),
              t('telemetry.title2'),
              t('telemetry.title3'),
            ]}
          />
        </Text>
        <Text as={'p'}>{t('telemetry.desc')}</Text>
      </Flexbox>
      <Steps
        className={styles.steps}
        orientation={'vertical'}
        styles={{ indicator: { border: 'none', height: 32, width: 32 } }}
        items={[
          {
            description: (
              <Text as={'p'} color={cssVar.colorTextSecondary} style={{ marginBottom: 16 }}>
                {t('telemetry.rows.create.desc')}
              </Text>
            ),
            icon: <IconAvatar icon={PencilRulerIcon} />,
            title: (
              <Text as={'h2'} fontSize={16}>
                {t('telemetry.rows.create.title')}
              </Text>
            ),
          },
          {
            description: (
              <Text as={'p'} color={cssVar.colorTextSecondary} style={{ marginBottom: 16 }}>
                {t('telemetry.rows.collaborate.desc')}
              </Text>
            ),
            icon: <IconAvatar icon={HeartHandshakeIcon} />,
            title: (
              <Text as={'h2'} fontSize={16}>
                {t('telemetry.rows.collaborate.title')}
              </Text>
            ),
          },
          {
            description: (
              <Text as={'p'} color={cssVar.colorTextSecondary}>
                {t('telemetry.rows.evolve.desc')}
              </Text>
            ),
            icon: <IconAvatar icon={BrainIcon} />,
            title: (
              <Text as={'h2'} fontSize={16}>
                {t('telemetry.rows.evolve.title')}
              </Text>
            ),
          },
        ]}
      />
      <Flexbox gap={8}>
        <Text as={'p'} color={cssVar.colorTextSecondary}>
          {t('telemetry.rows.privacy.desc', { appName: brandName })}
        </Text>
        <Flexbox horizontal align="center" gap={8}>
          <Switch
            checked={telemetryEnabled}
            disabled={isNavigating}
            id={switchId}
            onChange={setTelemetryEnabled}
          />
          <label htmlFor={switchId} style={{ cursor: 'pointer' }}>
            <Text>{t('telemetry.rows.privacy.title', { appName: brandName })}</Text>
          </label>
        </Flexbox>
      </Flexbox>
      {saveFailed && (
        <Text color={cssVar.colorError} role="alert">
          {t('telemetry.saveFailed')}
        </Text>
      )}
      <Button
        disabled={isNavigating}
        loading={isNavigating}
        size={'large'}
        variant="primary"
        style={{
          marginBlock: 8,
          maxWidth: 240,
        }}
        onClick={handleChoice}
      >
        {t('telemetry.next')}
      </Button>
      {/* Keep the centered controls stationary when the notice is hidden. */}
      <Block
        horizontal
        align="flex-start"
        gap={8}
        style={{ visibility: telemetryEnabled ? 'visible' : 'hidden' }}
        variant={'borderless'}
      >
        <Icon icon={ShieldCheck} size={16} style={{ color: cssVar.colorSuccess, flexShrink: 0 }} />
        <Text fontSize={12} type="secondary">
          {/* New window: Desktop hands it to the system browser, Web keeps onboarding progress */}
          <Trans
            i18nKey={'telemetry.agreement'}
            ns={'onboarding'}
            components={{
              privacy: (
                <a
                  href={PRIVACY_URL}
                  rel="noopener noreferrer"
                  style={{ color: 'inherit', cursor: 'pointer', textDecoration: 'underline' }}
                  target="_blank"
                >
                  {t('telemetry.privacy')}
                </a>
              ),
              terms: (
                <a
                  href={TERMS_URL}
                  rel="noopener noreferrer"
                  style={{ color: 'inherit', cursor: 'pointer', textDecoration: 'underline' }}
                  target="_blank"
                >
                  {t('telemetry.terms')}
                </a>
              ),
            }}
          />
        </Text>
      </Block>
    </Flexbox>
  );
});

TelemetryStep.displayName = 'TelemetryStep';

export default TelemetryStep;
