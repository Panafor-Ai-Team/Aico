import { Alert, Button, createStaticStyles, Input, Text } from '@lobehub/ui';
import { Form, type FormInstance } from '@lobehub/ui/form';
import { type CSSProperties, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import AuthSocialButtons from '@/features/Auth/AuthSocialButtons';
import { emailInputClassNames } from '@/features/Auth/identifierStyles';
import AuthCard from '@/features/AuthCard';
import { AuthAgreement, useAuthAgreement } from '@/features/AuthShell';

const FIELD_STYLE: CSSProperties = { gap: 0, paddingBlock: '0 16px' };

const styles = createStaticStyles(({ css, cssVar }) => ({
  fieldLabel: css`
    margin-block-end: 6px;
    font-size: 13px;
    color: ${cssVar.colorTextSecondary};
  `,
  footerLink: css`
    cursor: pointer;
    font-weight: 600;
    color: ${cssVar.colorPrimary};
    text-decoration: none;

    &:hover {
      color: ${cssVar.colorPrimaryHover};
    }
  `,
  inlineLink: css`
    cursor: pointer;
    color: ${cssVar.colorPrimary};
    text-decoration: underline;
  `,
}));

export const EMAIL_REGEX = /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/;
export const USERNAME_REGEX = /^\w+$/;

export interface SignInEmailStepProps {
  agreementChecked?: boolean;
  continueWithAgreement?: (continueAction: () => void) => void;
  disableEmailPassword?: boolean;
  disableSignUp?: boolean;
  form: FormInstance<{ email: string }>;
  isSocialOnly: boolean;
  loading: boolean;
  oAuthSSOProviders: string[];
  onGoToPhone: () => void;
  onGoToSignup: () => void;
  onResetEmail: () => void;
  onSetPassword: () => void;
  onSocialSignIn: (provider: string) => void;
  serverConfigInit: boolean;
  sessionExpired?: boolean;
  setAgreementChecked?: (checked: boolean) => void;
  socialLoading: string | null;
}

export const SignInEmailStep = ({
  agreementChecked: agreementCheckedProp,
  continueWithAgreement: continueWithAgreementProp,
  disableEmailPassword,
  disableSignUp,
  form,
  isSocialOnly,
  loading,
  oAuthSSOProviders,
  serverConfigInit,
  sessionExpired,
  setAgreementChecked: setAgreementCheckedProp,
  socialLoading,
  onGoToPhone,
  onGoToSignup,
  onResetEmail,
  onSetPassword,
  onSocialSignIn,
}: SignInEmailStepProps) => {
  const { t } = useTranslation('auth');
  const localAgreement = useAuthAgreement();
  const agreementChecked = agreementCheckedProp ?? localAgreement.agreementChecked;
  const continueWithAgreement = continueWithAgreementProp ?? localAgreement.continueWithAgreement;
  const setAgreementChecked = setAgreementCheckedProp ?? localAgreement.setAgreementChecked;
  const emailInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailInputRef.current?.focus();
  }, []);

  // Config is injected synchronously via window.__SERVER_CONFIG__, so the email
  // form is the primary path unless the account is social-only.
  const showEmailForm = !disableEmailPassword && !isSocialOnly;
  const showAuthMethods = serverConfigInit;

  return (
    <AuthCard title={t('betterAuth.signin.emailStep.title')}>
      {sessionExpired && (
        <Alert
          showIcon
          message={t('betterAuth.signin.sessionExpired')}
          style={{ marginBlockEnd: 12 }}
          type="warning"
          variant="filled"
        />
      )}
      {showAuthMethods && (
        <AuthSocialButtons
          oAuthSSOProviders={oAuthSSOProviders}
          showDivider={showEmailForm}
          socialLoading={socialLoading}
          onPhoneClick={onGoToPhone}
          onSocialSignIn={(provider) =>
            continueWithAgreement(() => {
              onSocialSignIn(provider);
            })
          }
        />
      )}
      {serverConfigInit && disableEmailPassword && oAuthSSOProviders.length === 0 && (
        <Alert showIcon description={t('betterAuth.signin.ssoOnlyNoProviders')} type="warning" />
      )}
      {showEmailForm && (
        <Form form={form} gap={0} layout="vertical" variant="plain">
          <Form.Field
            label={<span className={styles.fieldLabel}>{t('betterAuth.signin.emailLabel')}</span>}
            name="email"
            style={FIELD_STYLE}
            validate={(value: string) => {
              const trimmedValue = (value || '').trim();
              if (!trimmedValue) return t('betterAuth.errors.emailRequired');
              if (EMAIL_REGEX.test(trimmedValue) || USERNAME_REGEX.test(trimmedValue)) return;
              return t('betterAuth.errors.emailInvalid');
            }}
          >
            <Input
              autoComplete="username"
              classNames={emailInputClassNames}
              dir="ltr"
              inputMode="email"
              placeholder={t('betterAuth.signin.emailPlaceholder')}
              ref={emailInputRef}
              size="large"
            />
          </Form.Field>
          <AuthAgreement checked={agreementChecked} onChange={setAgreementChecked} />
          <Button block htmlType="submit" loading={loading} size="large" type="primary">
            {t('betterAuth.signin.nextStep')}
          </Button>
        </Form>
      )}
      {isSocialOnly && (
        <Alert
          showIcon
          style={{ marginTop: 4 }}
          type="info"
          description={
            <>
              {t('betterAuth.signin.socialOnlyHint')}{' '}
              <a
                className={styles.inlineLink}
                role="button"
                tabIndex={0}
                onClick={onSetPassword}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSetPassword();
                  }
                }}
              >
                {t('betterAuth.signin.setPassword')}
              </a>
            </>
          }
        />
      )}
      {isSocialOnly && (
        <Text align={'center'} fontSize={13} type={'secondary'}>
          <a
            className={styles.inlineLink}
            role="button"
            tabIndex={0}
            onClick={onResetEmail}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onResetEmail();
              }
            }}
          >
            {t('betterAuth.signin.emailSent.changeEmail')}
          </a>
        </Text>
      )}
      {!showEmailForm && <AuthAgreement />}
      {showEmailForm && !disableSignUp && (
        <Text align={'center'} fontSize={13} style={{ marginTop: 4 }} type={'secondary'}>
          {t('betterAuth.signin.noAccount')}{' '}
          <a
            className={styles.footerLink}
            role="button"
            tabIndex={0}
            onClick={onGoToSignup}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onGoToSignup();
              }
            }}
          >
            {t('betterAuth.signin.signupLink')}
          </a>
        </Text>
      )}
    </AuthCard>
  );
};
