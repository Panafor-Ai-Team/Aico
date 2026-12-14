'use client';

import { Button, Divider, Flexbox, Icon, Text } from '@lobehub/ui';
import { Smartphone } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import AuthIcons from '@/components/AuthIcons';

const getProviderName = (provider: string) =>
  provider.toLowerCase().replaceAll(/(^|[_-])([a-z])/g, (_, __, c) => c.toUpperCase());

export interface AuthSocialButtonsProps {
  oAuthSSOProviders: string[];
  onPhoneClick?: () => void;
  onSocialSignIn: (provider: string) => void;
  phoneDisabled?: boolean;
  phoneDisabledHintKey?: 'betterAuth.signup.phoneDisabledHint';
  phoneLabelKey?: 'betterAuth.signin.continueWithPhone' | 'betterAuth.signup.phoneLink';
  showDivider?: boolean;
  socialLoading: string | null;
}

export const AuthSocialButtons = memo<AuthSocialButtonsProps>(
  ({
    phoneDisabled = false,
    phoneDisabledHintKey,
    oAuthSSOProviders,
    onPhoneClick,
    onSocialSignIn,
    phoneLabelKey = 'betterAuth.signin.continueWithPhone',
    showDivider = true,
    socialLoading,
  }) => {
    const { t } = useTranslation('auth');

    if (oAuthSSOProviders.length === 0 && !onPhoneClick) return null;

    const getProviderLabel = (provider: string) => {
      const normalized = provider.toLowerCase() === 'oidc' ? 'OIDC' : getProviderName(provider);
      const normalizedKey = normalized.replaceAll(/[^\da-z]/gi, '');
      const key = `betterAuth.signin.continueWith${normalizedKey}`;
      return t(key, { defaultValue: normalized });
    };

    const phoneLabel = t(phoneLabelKey);
    const phoneDisabledHint = phoneDisabledHintKey ? t(phoneDisabledHintKey) : null;

    return (
      <Flexbox gap={12}>
        {oAuthSSOProviders.map((provider) => (
          <Button
            block
            htmlType="button"
            icon={<Icon icon={AuthIcons(provider, 18)} />}
            key={provider}
            loading={socialLoading === provider}
            size="large"
            variant="secondary"
            onClick={() => onSocialSignIn(provider)}
          >
            {getProviderLabel(provider)}
          </Button>
        ))}
        {onPhoneClick && (
          <Button
            block
            disabled={phoneDisabled}
            htmlType="button"
            icon={Smartphone}
            size="large"
            title={phoneDisabledHint || undefined}
            variant="secondary"
            onClick={onPhoneClick}
          >
            {phoneLabel}
          </Button>
        )}
        {phoneDisabledHint ? (
          <Text align="center" fontSize={12} type="secondary">
            {phoneDisabledHint}
          </Text>
        ) : null}
        {showDivider && (
          <Divider style={{ marginBlock: 4 }}>
            <Text fontSize={13} type="secondary">
              {t('betterAuth.signin.orContinueWith')}
            </Text>
          </Divider>
        )}
      </Flexbox>
    );
  },
);

AuthSocialButtons.displayName = 'AuthSocialButtons';

export default AuthSocialButtons;
