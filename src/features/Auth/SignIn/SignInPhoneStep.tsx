'use client';

import { BRANDING_NAME } from '@lobechat/business-const';
import { Button, createStaticStyles, Flexbox, Icon, Input, Text } from '@lobehub/ui';
import { Form, type FormInstance } from '@lobehub/ui/form';
import { Smartphone } from 'lucide-react';
import { type CSSProperties, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { OtpCodeInput } from '@/features/Auth/OtpCodeInput';
import AuthCard from '@/features/AuthCard';
import { AuthAgreement, useAuthAgreement } from '@/features/AuthShell';
import { isValidIranianPhoneNumber } from '@/libs/better-auth/phone';

const FIELD_STYLE: CSSProperties = { gap: 0, paddingBlock: '0 16px' };

const styles = createStaticStyles(({ css, cssVar }) => ({
  inlineLink: css`
    cursor: pointer;
    color: ${cssVar.colorPrimary};
    text-decoration: underline;
  `,
}));

export interface SignInPhoneStepProps {
  agreementChecked?: boolean;
  loading: boolean;
  onBackToEmail: () => void;
  onResend: () => Promise<void>;
  otpForm: FormInstance<{ code: string }>;
  phoneDisplay?: string;
  phoneForm: FormInstance<{ phoneNumber: string }>;
  resending: boolean;
  setAgreementChecked?: (checked: boolean) => void;
  step: 'phone' | 'phoneOtp';
}

export const SignInPhoneStep = ({
  agreementChecked: agreementCheckedProp,
  loading,
  onBackToEmail,
  onResend,
  otpForm,
  phoneDisplay,
  phoneForm,
  resending,
  setAgreementChecked: setAgreementCheckedProp,
  step,
}: SignInPhoneStepProps) => {
  const { t } = useTranslation('auth');
  const localAgreement = useAuthAgreement();
  const agreementChecked = agreementCheckedProp ?? localAgreement.agreementChecked;
  const setAgreementChecked = setAgreementCheckedProp ?? localAgreement.setAgreementChecked;
  const phoneInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === 'phone') phoneInputRef.current?.focus();
  }, [step]);

  if (step === 'phoneOtp') {
    return (
      <AuthCard title={t('betterAuth.signin.phone.otpTitle', { appName: BRANDING_NAME })}>
        <Text style={{ marginBottom: 16 }} type="secondary">
          {t('betterAuth.signin.phone.otpDescription', { phone: phoneDisplay })}
        </Text>
        <Form form={otpForm} gap={0} layout="vertical" variant="plain">
          <Form.Field
            name="code"
            style={FIELD_STYLE}
            validate={(value: string) => {
              if (!value) return t('betterAuth.verifyPhone.otp.required');
              if (value.length !== 6) return t('betterAuth.verifyPhone.otp.length');
            }}
          >
            <OtpCodeInput autoFocus />
          </Form.Field>
          <Button block htmlType="submit" loading={loading} size="large" type="primary">
            {t('betterAuth.signin.phone.submitOtp')}
          </Button>
        </Form>
        <Flexbox gap={8} style={{ marginTop: 16 }}>
          <Button
            block
            disabled={resending}
            loading={resending}
            type="text"
            onClick={() => void onResend()}
          >
            {t('betterAuth.verifyPhone.otp.resend')}
          </Button>
          <Text align="center" fontSize={13} type="secondary">
            <a
              className={styles.inlineLink}
              role="button"
              tabIndex={0}
              onClick={onBackToEmail}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onBackToEmail();
                }
              }}
            >
              {t('betterAuth.signin.phone.useEmail')}
            </a>
          </Text>
        </Flexbox>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={t('betterAuth.signin.phone.title', { appName: BRANDING_NAME })}>
      <Text style={{ marginBottom: 16 }} type="secondary">
        {t('betterAuth.signin.phone.description')}
      </Text>
      <Form form={phoneForm} gap={0} layout="vertical" variant="plain">
        <Form.Field
          name="phoneNumber"
          style={FIELD_STYLE}
          validate={(value: string) => {
            if (!value) return t('betterAuth.verifyPhone.phone.required');
            if (!isValidIranianPhoneNumber(String(value))) {
              return t('betterAuth.verifyPhone.phone.invalid');
            }
          }}
        >
          <Input
            autoComplete="tel"
            dir="ltr"
            inputMode="tel"
            placeholder={t('betterAuth.verifyPhone.phone.placeholder')}
            prefix={<Icon icon={Smartphone} style={{ marginInline: 6 }} />}
            ref={phoneInputRef}
            size="large"
          />
        </Form.Field>
        <AuthAgreement checked={agreementChecked} onChange={setAgreementChecked} />
        <Button block htmlType="submit" loading={loading} size="large" type="primary">
          {t('betterAuth.signin.phone.sendCode')}
        </Button>
      </Form>
      <Text align="center" fontSize={13} style={{ marginTop: 16 }} type="secondary">
        <a
          className={styles.inlineLink}
          role="button"
          tabIndex={0}
          onClick={onBackToEmail}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onBackToEmail();
            }
          }}
        >
          {t('betterAuth.signin.phone.useEmail')}
        </a>
      </Text>
    </AuthCard>
  );
};
