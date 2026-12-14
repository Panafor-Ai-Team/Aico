'use client';

import { Block, Button, Flexbox, Input, InputPassword, Text, toast } from '@lobehub/ui';
import { Form, useForm } from '@lobehub/ui/form';
import { ShieldIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { resolveAicoErrorMessage } from '@/business/client/resolveAicoErrorMessage';
import { aicoPanelStyles } from '@/features/AicoPanels';
import { EMAIL_REGEX } from '@/features/Auth/SignIn/SignInEmailStep';
import AuthLangButton from '@/features/AuthShell/AuthLangButton';

interface LoginFormValues {
  email: string;
  password: string;
}

const ControlPlaneLogin = () => {
  const { t } = useTranslation('aico');
  const [loading, setLoading] = useState(false);

  const onFinish = async (values: LoginFormValues) => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/sign-in', {
        body: JSON.stringify({
          email: values.email.trim(),
          password: values.password,
        }),
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;

      if (!response.ok) {
        toast.error(
          resolveAicoErrorMessage(payload?.error?.message, t) ?? t('platform.loginFailed'),
        );
        return;
      }

      window.location.reload();
    } catch (error) {
      console.error('Control plane sign-in failed', error);
      toast.error(t('platform.loginFailed'));
    } finally {
      setLoading(false);
    }
  };

  const form = useForm<LoginFormValues>({
    initialValues: { email: '', password: '' },
    onSubmit: (values) => {
      void onFinish(values);
    },
  });

  return (
    <Flexbox
      className={aicoPanelStyles.page}
      gap={16}
      style={{ maxWidth: 420, margin: '10vh auto' }}
    >
      <Flexbox gap={4}>
        <Flexbox horizontal align="center" justify="space-between">
          <Flexbox horizontal align="center" gap={8}>
            <ShieldIcon size={20} />
            <Text strong as="h1" style={{ fontSize: 22, margin: 0 }}>
              {t('platform.loginTitle')}
            </Text>
          </Flexbox>
          <AuthLangButton />
        </Flexbox>
        <Text type="secondary">{t('platform.loginSubtitle')}</Text>
      </Flexbox>

      <Block className={aicoPanelStyles.section} variant="outlined">
        <Form form={form} layout="vertical" variant="plain">
          <Form.Field
            required
            label={t('platform.loginEmail')}
            name="email"
            validate={(value: string) => {
              if (!value || !EMAIL_REGEX.test(value.trim())) return t('platform.loginEmail');
            }}
          >
            <Input autoFocus autoComplete="username" size="large" type="email" />
          </Form.Field>
          <Form.Field required label={t('platform.loginPassword')} name="password">
            <InputPassword autoComplete="current-password" size="large" />
          </Form.Field>
          <Button block htmlType="submit" loading={loading} type="primary">
            {t('platform.loginSubmit')}
          </Button>
        </Form>
      </Block>
    </Flexbox>
  );
};

export default ControlPlaneLogin;
