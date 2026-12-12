'use client';

import { Button, createStaticStyles,Input, InputPassword, Text } from '@lobehub/ui';
import { Form } from '@lobehub/ui/form';
import { type CSSProperties, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';

import AuthSocialButtons from '@/features/Auth/AuthSocialButtons';
import { EMAIL_REGEX } from '@/features/Auth/SignIn/SignInEmailStep';
import { AuthCard } from '@/features/AuthCard';
import { AuthAgreement, useAuthServerConfigStore } from '@/features/AuthShell';
import { trackLoginOrSignupClicked } from '@/features/User/UserLoginOrSignup/trackLoginOrSignupClicked';
import { PASSWORD_MIN_LENGTH } from '@/libs/better-auth/plugins/password-policy';

import { useSignUp } from './useSignUp';

const FIELD_STYLE: CSSProperties = { gap: 0, paddingBlock: '0 16px' };

const styles = createStaticStyles(({ css, cssVar }) => ({
  /**
   * Email is inherently LTR once filled, but Persian placeholders must sit on the
   * inline-start edge (right under dir=rtl). `type="email"` + UA LTR often pins the
   * empty field left; keep text + inputMode and flip direction while placeholder-shown.
   */
  emailInput: css`
    html[dir='rtl'] &:placeholder-shown {
      direction: rtl;
      text-align: start;
    }

    html[dir='rtl'] &:not(:placeholder-shown) {
      direction: ltr;
      text-align: start;
    }
  `,
  fieldLabel: css`
    margin-block-end: 6px;
    font-size: 13px;
    color: ${cssVar.colorText};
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
  nameInput: css`
    html[dir='rtl'] & {
      direction: rtl;
      text-align: start;
    }
  `,
  nameRow: css`
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;

    /* Avoid min-content overflow clipping Persian labels in half-width columns */
    & > * {
      min-width: 0;
    }

    label {
      display: flex;

      width: 100%;
      max-width: 100%;
      height: auto;

      text-align: start;
      white-space: normal;
    }

    @media (width <= 420px) {
      grid-template-columns: 1fr;
    }
  `,
}));

const BetterAuthSignUpForm = () => {
  const {
    agreementChecked,
    businessElement,
    continueWithAgreement,
    form,
    loading,
    onSocialSignIn,
    setAgreementChecked,
    socialLoading,
  } = useSignUp();

  const { t } = useTranslation('auth');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const oAuthSSOProviders = useAuthServerConfigStore((s) => s.serverConfig.oAuthSSOProviders) || [];

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const email = searchParams.get('email');
    if (email) {
      form.setValue('email', email);
      passwordInputRef.current?.focus();
    } else {
      emailInputRef.current?.focus();
    }
  }, [searchParams, form]);

  const footer = (
    <Text align="center" fontSize={13} type="secondary">
      {t('betterAuth.signup.hasAccount')}{' '}
      <Link
        className={styles.footerLink}
        to={`/signin?${searchParams.toString()}`}
        onClick={(event) => {
          event.preventDefault();
          void trackLoginOrSignupClicked({ spm: 'signup.go_to_signin.click' }).finally(() => {
            navigate(`/signin?${searchParams.toString()}`);
          });
        }}
      >
        {t('betterAuth.signup.signinLink')}
      </Link>
    </Text>
  );

  const label = (text: string) => <span className={styles.fieldLabel}>{text}</span>;

  return (
    <AuthCard footer={footer} title={t('betterAuth.signup.title')}>
      <AuthSocialButtons
        phoneDisabled
        showDivider
        oAuthSSOProviders={oAuthSSOProviders}
        phoneDisabledHintKey="betterAuth.signup.phoneDisabledHint"
        phoneLabelKey="betterAuth.signup.phoneLink"
        socialLoading={socialLoading}
        onPhoneClick={() => {}}
        onSocialSignIn={(provider) =>
          continueWithAgreement(() => {
            void onSocialSignIn(provider);
          })
        }
      />
      <Form form={form} gap={0} layout="vertical" variant="plain">
        <div className={styles.nameRow}>
          <Form.Field
            label={label(t('betterAuth.signup.firstNameLabel'))}
            name="firstName"
            style={FIELD_STYLE}
          >
            <Input
              autoComplete="given-name"
              className={styles.nameInput}
              placeholder={t('betterAuth.signup.firstNamePlaceholder')}
              size="large"
            />
          </Form.Field>
          <Form.Field
            label={label(t('betterAuth.signup.lastNameLabel'))}
            name="lastName"
            style={FIELD_STYLE}
          >
            <Input
              autoComplete="family-name"
              className={styles.nameInput}
              placeholder={t('betterAuth.signup.lastNamePlaceholder')}
              size="large"
            />
          </Form.Field>
        </div>
        <Form.Field
          label={label(t('betterAuth.signup.emailLabel'))}
          name="email"
          style={FIELD_STYLE}
          validate={(value: string) => {
            if (!value) return t('betterAuth.errors.emailRequired');
            if (!EMAIL_REGEX.test(value.trim())) return t('betterAuth.errors.emailInvalid');
          }}
        >
          <Input
            autoComplete="email"
            className={styles.emailInput}
            inputMode="email"
            placeholder={t('betterAuth.signup.emailPlaceholder')}
            ref={emailInputRef}
            size="large"
          />
        </Form.Field>
        <Form.Field
          label={label(t('betterAuth.signup.passwordLabel'))}
          name="password"
          style={FIELD_STYLE}
          validate={(value: string) => {
            if (!value) return t('betterAuth.errors.passwordRequired');
            if (value.length < PASSWORD_MIN_LENGTH) {
              return t('betterAuth.errors.passwordMinLength');
            }
            if (value.length > 64) return t('betterAuth.errors.passwordMaxLength');
            const hasLetter = /[a-z]/i.test(value);
            const hasNumber = /\d/.test(value);
            if (!hasLetter || !hasNumber) return t('betterAuth.errors.passwordFormat');
          }}
        >
          <InputPassword
            autoComplete="new-password"
            placeholder={t('betterAuth.signup.passwordPlaceholder')}
            ref={passwordInputRef}
            size="large"
          />
        </Form.Field>
        <Form.Field
          deps={['password']}
          label={label(t('betterAuth.signup.confirmPasswordLabel'))}
          name="confirmPassword"
          style={FIELD_STYLE}
          validate={(value: string) => {
            if (!value) return t('betterAuth.errors.confirmPasswordRequired');
            if (form.getValue('password') !== value) {
              return t('betterAuth.errors.passwordMismatch');
            }
          }}
        >
          <InputPassword
            autoComplete="new-password"
            placeholder={t('betterAuth.signup.confirmPasswordPlaceholder')}
            size="large"
          />
        </Form.Field>

        {businessElement}

        <AuthAgreement checked={agreementChecked} onChange={setAgreementChecked} />
        <Button block htmlType="submit" loading={loading} size="large" type="primary">
          {t('betterAuth.signup.submit')}
        </Button>
      </Form>
    </AuthCard>
  );
};

export default BetterAuthSignUpForm;
