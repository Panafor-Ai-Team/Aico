import { toast } from '@lobehub/ui';
import { useForm } from '@lobehub/ui/form';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import type { CheckUserResponseData } from '@/app/(backend)/api/auth/check-user/route';
import type { ResolveUsernameResponseData } from '@/app/(backend)/api/auth/resolve-username/route';
import { useBusinessSignin } from '@/business/client/hooks/useBusinessSignin';
import { useAuthServerConfigStore } from '@/features/AuthShell';
import { useAuthAgreement } from '@/features/AuthShell/AuthAgreement';
import { trackLoginOrSignupClicked } from '@/features/User/UserLoginOrSignup/trackLoginOrSignupClicked';
import {
  getSession,
  phoneNumber as phoneNumberApi,
  requestPasswordReset,
  signIn,
} from '@/libs/better-auth/auth-client';
import {
  formatIranianPhoneForDisplay,
  normalizeIranianPhoneNumber,
} from '@/libs/better-auth/phone';
import { normalizeProviderId } from '@/libs/better-auth/utils/client';
import { type LooseTFunction } from '@/types/looseTranslation';
import {
  buildOnboardingRedirectUrl,
  sanitizeRedirectPath,
  toAbsoluteAuthCallbackUrl,
} from '@/utils/onboardingRedirect';

import { EMAIL_REGEX, USERNAME_REGEX } from './SignInEmailStep';

type Step = 'email' | 'password' | 'emailSent' | 'phone' | 'phoneOtp';

type SentEmailType = 'magicLink' | 'resetPassword';

interface SentEmailInfo {
  email: string;
  type: SentEmailType;
}

interface SignInFormValues {
  email: string;
  password: string;
}

interface ResolvedEmailResult {
  email?: string;
  identifierType: 'email' | 'username';
  /** Present for username identifiers; the email never reaches the client (QA A01). */
  ticket?: string;
}

const mapPhoneOtpError = (code: string | undefined, fallback: string, t: LooseTFunction) => {
  switch (code) {
    case 'INVALID_OTP': {
      return t('betterAuth.verifyPhone.errors.invalidOtp');
    }
    case 'OTP_EXPIRED': {
      return t('betterAuth.verifyPhone.errors.otpExpired');
    }
    case 'TOO_MANY_ATTEMPTS': {
      return t('betterAuth.verifyPhone.errors.tooManyAttempts');
    }
    case 'INVALID_PHONE_NUMBER': {
      return t('betterAuth.verifyPhone.errors.invalidPhone');
    }
    case 'PHONE_NUMBER_EXIST': {
      return t('betterAuth.verifyPhone.errors.phoneExists');
    }
    case 'PHONE_NUMBER_NOT_VERIFIED':
    case 'PHONE_NUMBER_NOT_EXIST': {
      return t('betterAuth.verifyPhone.errors.phoneNotVerifiedForLogin');
    }
    default: {
      if (code === 'TOO_MANY_REQUESTS' || fallback.toLowerCase().includes('too many')) {
        return t('betterAuth.verifyPhone.errors.rateLimited');
      }
      return fallback || t('betterAuth.verifyPhone.errors.generic');
    }
  }
};

export const useSignIn = () => {
  const { t } = useTranslation('auth');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sessionExpired = searchParams.get('reason') === 'sessionExpired';
  const disableEmailPassword = useAuthServerConfigStore(
    (s) => s.serverConfig.disableEmailPassword || false,
  );
  const disableSignUp = useAuthServerConfigStore((s) => s.serverConfig.disableSignUp || false);
  const enableBusinessFeatures = useAuthServerConfigStore(
    (s) => s.serverConfig.enableBusinessFeatures || false,
  );
  const { agreementChecked, continueWithAgreement, setAgreementChecked } = useAuthAgreement();
  const [loading, setLoading] = useState(false);
  // Locks the email-dispatch actions (magic link / password reset / resend) so a
  // slow network can't be double-clicked into multiple emails.
  const [sending, setSending] = useState(false);
  const [resending, setResending] = useState(false);
  const [socialLoading, setSocialLoading] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(() =>
    searchParams.get('mode') === 'phone' ? 'phone' : 'email',
  );
  const [email, setEmail] = useState('');
  const [signInTicket, setSignInTicket] = useState<string | null>(null);
  const [phoneE164, setPhoneE164] = useState('');
  const [sentInfo, setSentInfo] = useState<SentEmailInfo | null>(null);
  const [isSocialOnly, setIsSocialOnly] = useState(false);
  const serverConfigInit = useAuthServerConfigStore((s) => s.serverConfigInit);
  const oAuthSSOProviders = useAuthServerConfigStore((s) => s.serverConfig.oAuthSSOProviders) || [];
  const { getAdditionalData, preSocialSigninCheck, ssoProviders } = useBusinessSignin();
  const form = useForm<SignInFormValues>({
    initialValues: { email: '', password: '' },
    onSubmit: (values) => {
      if (step === 'password') {
        void handleSignIn(values);
        return;
      }
      continueWithAgreement(() => {
        void handleCheckUser(values);
      });
    },
  });
  const phoneForm = useForm<{ phoneNumber: string }>({
    initialValues: { phoneNumber: '' },
    onSubmit: (values) => {
      continueWithAgreement(() => {
        void handleSendPhoneOtp(values);
      });
    },
  });
  const otpForm = useForm<{ code: string }>({
    initialValues: { code: '' },
    onSubmit: (values) => {
      void handleVerifyPhoneOtp(values);
    },
  });

  useEffect(() => {
    const emailParam = searchParams.get('email');
    if (emailParam) form.setValue('email', emailParam);
  }, [searchParams, form]);

  useEffect(() => {
    if (searchParams.get('mode') === 'phone') setStep('phone');
  }, [searchParams]);

  const handleSendMagicLink = async (targetEmail?: string): Promise<boolean> => {
    if (sending) return false;
    try {
      const emailValue =
        targetEmail ||
        (await form
          .validate(['email'])
          .then(({ valid }) => (valid ? form.getValue('email') : null)));
      if (!emailValue) return false;

      setSending(true);
      const callbackUrl = searchParams.get('callbackUrl') || '/';
      const { error } = await signIn.magicLink({
        // QA A02: never hand the raw callbackUrl to the server — sanitize
        // client-side first, then bind to this origin when it is a safe path.
        callbackURL: toAbsoluteAuthCallbackUrl(
          sanitizeRedirectPath(callbackUrl),
          window.location.origin,
        ),
        email: emailValue,
        // First-time magic-link users land on onboarding first
        newUserCallbackURL: buildOnboardingRedirectUrl(callbackUrl),
      });
      if (error) {
        toast.error(error.message || t('betterAuth.signin.magicLinkError'));
        return false;
      }
      // Success is a forward step, not a fleeting toast: land on a persistent
      // "check your inbox" screen (ux Act §3.5).
      setSentInfo({ email: emailValue, type: 'magicLink' });
      setStep('emailSent');
      return true;
    } catch (error) {
      if (!(error as any)?.errorFields) {
        console.error('Magic link error:', error);
        toast.error(t('betterAuth.signin.magicLinkError'));
      }
      return false;
    } finally {
      setSending(false);
    }
  };

  const resolveEmailFromIdentifier = async (
    identifier: string,
  ): Promise<ResolvedEmailResult | null> => {
    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier) return null;

    const isEmailIdentifier = EMAIL_REGEX.test(trimmedIdentifier);
    if (isEmailIdentifier)
      return { email: trimmedIdentifier.toLowerCase(), identifierType: 'email' };

    if (!USERNAME_REGEX.test(trimmedIdentifier)) {
      toast.error(t('betterAuth.errors.emailInvalid'));
      return null;
    }

    try {
      const response = await fetch('/api/auth/resolve-username', {
        body: JSON.stringify({ username: trimmedIdentifier }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
      const data: ResolveUsernameResponseData = await response.json();
      if (!response.ok || !data.exists || !data.ticket) {
        toast.error(t('betterAuth.errors.usernameNotRegistered'));
        return null;
      }
      return { identifierType: 'username', ticket: data.ticket };
    } catch (error) {
      console.error('Error resolving username:', error);
      toast.error(t('betterAuth.signin.error'));
      return null;
    }
  };

  const handleCheckUser = async (values: Pick<SignInFormValues, 'email'>) => {
    setLoading(true);
    await trackLoginOrSignupClicked({ spm: 'signin.email_step.submit' });

    try {
      const resolvedEmail = await resolveEmailFromIdentifier(values.email);
      if (!resolvedEmail) return;

      const { email: targetEmail, identifierType, ticket } = resolvedEmail;

      // Username identifiers carry an opaque ticket instead of the email
      // (QA A01): the account exists, so go straight to the password step
      // and redeem the ticket server-side at sign-in.
      if (identifierType === 'username' && ticket) {
        setEmail(values.email.trim());
        setSignInTicket(ticket);
        setStep('password');
        setIsSocialOnly(false);
        return;
      }

      const response = await fetch('/api/auth/check-user', {
        body: JSON.stringify({ email: targetEmail }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
      // QA A05: a failed check (5xx/429) used to parse as `exists:false` and
      // bounce an existing user to signup. Only a successful not-found
      // response may do that.
      if (!response.ok) {
        toast.error(t('betterAuth.signin.error'));
        return;
      }
      const data: CheckUserResponseData = await response.json();

      if (!data.exists) {
        if (identifierType === 'username') {
          toast.error(t('betterAuth.errors.usernameNotRegistered'));
          return;
        }
        const callbackUrl = searchParams.get('callbackUrl') || '/';
        const signupParams = new URLSearchParams();
        signupParams.set('email', targetEmail ?? '');
        signupParams.set('callbackUrl', callbackUrl);
        const utmSource = searchParams.get('utm_source');
        if (utmSource) signupParams.set('utm_source', utmSource);
        const referral = searchParams.get('referral');
        if (referral) signupParams.set('referral', referral);
        navigate(`/signup?${signupParams.toString()}`);
        return;
      }

      setEmail(targetEmail ?? '');
      // AUTH-001: check-user no longer returns hasPassword. Always offer the password
      // step for existing accounts; social SSO remains on the email step (back).
      // Magic-link auto-branch removed — it required an auth-method oracle.
      setStep('password');
      setIsSocialOnly(false);
    } catch (error) {
      console.error('Error checking user:', error);
      toast.error(t('betterAuth.signin.error'));
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async (values: Pick<SignInFormValues, 'password'>) => {
    setLoading(true);
    await trackLoginOrSignupClicked({ spm: 'signin.password_step.submit' });

    try {
      const callbackUrl = searchParams.get('callbackUrl') || '/';

      // Username flow (QA A01): redeem the ticket server-side; the email
      // never reaches the client.
      if (signInTicket) {
        const response = await fetch('/api/auth/signin-ticket', {
          body: JSON.stringify({ password: values.password, ticket: signInTicket }),
          headers: { 'Content-Type': 'application/json' },
          method: 'POST',
        });
        if (response.ok) {
          window.location.href = sanitizeRedirectPath(callbackUrl);
          return;
        }
        const data = (await response.json().catch(() => null)) as {
          code?: string;
          message?: string;
        } | null;
        form.setErrors({
          password: data?.message || t('betterAuth.signin.error'),
        });
        return;
      }

      const result = await signIn.email(
        {
          // QA A02: sanitize here too; the success redirect re-sanitizes.
          callbackURL: toAbsoluteAuthCallbackUrl(
            sanitizeRedirectPath(callbackUrl),
            window.location.origin,
          ),
          email,
          password: values.password,
        },
        {
          onError: (ctx: { error: { code?: string; message?: string; status?: number } }) => {
            console.error('Sign in error:', ctx.error);
            const code = String(ctx.error.code || '').toUpperCase();
            if (ctx.error.status === 403 && (code === 'BANNED_USER' || code === 'USER_BANNED')) {
              form.setErrors({
                password:
                  ctx.error.message || 'Your account has been deactivated. Please contact support.',
              });
              return;
            }
            if (ctx.error.status === 403) {
              navigate(
                `/verify-email?email=${encodeURIComponent(email)}&callbackUrl=${encodeURIComponent(callbackUrl)}`,
              );
            }
          },
          // callbackUrl targets the main app, outside this auth SPA — full page load required
          onSuccess: () => {
            window.location.href = sanitizeRedirectPath(callbackUrl);
          },
        },
      );

      if (result.error) {
        const code = String(result.error.code || '').toUpperCase();
        const isBan = code === 'BANNED_USER' || code === 'USER_BANNED';
        if (result.error.status !== 403 || isBan) {
          // Wrong password is the most common sign-in failure. Keep the error
          // pinned inline on the field (persistent, with retry context) rather
          // than a toast that vanishes in 3s (ux Read §1.1 / Same-Page Error).
          form.setErrors({
            password: result.error.message || t('betterAuth.signin.error'),
          });
        }
      }
    } catch (error) {
      console.error('Sign in error:', error);
      toast.error(t('betterAuth.signin.error'));
    } finally {
      setLoading(false);
    }
  };

  const handleSocialSignIn = async (provider: string) => {
    setSocialLoading(provider);
    const normalizedProvider = normalizeProviderId(provider);
    await trackLoginOrSignupClicked({
      provider: normalizedProvider,
      spm: 'signin.social.click',
    });

    try {
      if (enableBusinessFeatures && !(await preSocialSigninCheck())) {
        setSocialLoading(null);
        return;
      }

      const callbackUrl = searchParams.get('callbackUrl') || '/';
      // First-time OAuth users land on onboarding first (phone verify is only for trial)
      const newUserCallbackURL = buildOnboardingRedirectUrl(callbackUrl);
      const additionalData = await getAdditionalData();
      const result = await signIn.social({
        additionalData,
        // QA A02: same sanitization as the magic-link path above.
        callbackURL: toAbsoluteAuthCallbackUrl(
          sanitizeRedirectPath(callbackUrl),
          window.location.origin,
        ),
        newUserCallbackURL,
        provider: normalizedProvider,
      });

      if (result && 'error' in result && result.error) throw result.error;
    } catch (error) {
      console.error(`${normalizedProvider} sign in error:`, error);
      toast.error(t('betterAuth.signin.socialError'));
    } finally {
      setSocialLoading(null);
    }
  };

  const handleBackToEmail = () => {
    setStep('email');
    setEmail('');
    setSignInTicket(null);
    setPhoneE164('');
    setIsSocialOnly(false);
    otpForm.reset();
    phoneForm.reset();
    // Drop the previous account's password + any inline error. The form
    // instance is shared across steps and defaults to preserve, so without this
    // the next email's password step remounts pre-filled with the stale value.
    form.resetField('password');
  };

  const handleGoToPhone = () => {
    setStep('phone');
    setPhoneE164('');
    otpForm.reset();
  };

  const sendPhoneOtp = async (rawPhone: string): Promise<boolean> => {
    const normalized = normalizeIranianPhoneNumber(rawPhone);
    if (!normalized) {
      toast.error(t('betterAuth.verifyPhone.phone.invalid'));
      return false;
    }

    const { error } = await phoneNumberApi.sendOtp({ phoneNumber: normalized });
    if (error) {
      toast.error(mapPhoneOtpError(error.code, error.message || '', t));
      return false;
    }

    setPhoneE164(normalized);
    setStep('phoneOtp');
    return true;
  };

  const handleSendPhoneOtp = async (values: { phoneNumber: string }) => {
    setLoading(true);
    await trackLoginOrSignupClicked({ spm: 'signin.phone.send_otp.click' });
    try {
      await sendPhoneOtp(values.phoneNumber);
    } finally {
      setLoading(false);
    }
  };

  const handleResendPhoneOtp = async () => {
    if (!phoneE164 || resending) return;
    setResending(true);
    try {
      const ok = await sendPhoneOtp(phoneE164);
      if (ok) toast.success(t('betterAuth.verifyPhone.otp.resent'));
    } finally {
      setResending(false);
    }
  };

  const handleVerifyPhoneOtp = async (values: { code: string }) => {
    if (!phoneE164) return;
    setLoading(true);
    await trackLoginOrSignupClicked({ spm: 'signin.phone.verify_otp.click' });
    try {
      const callbackUrl = searchParams.get('callbackUrl') || '/';
      const { error } = await phoneNumberApi.verify({
        code: values.code,
        phoneNumber: phoneE164,
      });

      if (error) {
        toast.error(mapPhoneOtpError(error.code, error.message || '', t));
        return;
      }

      // QA A06: a verified OTP is not proof a session exists. Only redirect
      // when the session read-back confirms sign-in; otherwise surface an
      // error instead of bouncing the user into an unauthenticated onboarding.
      const session = await getSession().catch(() => null);
      if (!session?.data?.user) {
        toast.error(t('betterAuth.signin.error'));
        return;
      }

      // Phone OTP signs in existing verified-phone users only (signup via phone is disabled).
      // Finished users are bounced home by useUserStateRedirect once user state loads.
      window.location.href = buildOnboardingRedirectUrl(callbackUrl);
    } finally {
      setLoading(false);
    }
  };

  const handleGoToSignup = () => {
    const currentEmail = form.getValue('email');
    const callbackUrl = searchParams.get('callbackUrl') || '/';
    const params = new URLSearchParams();
    if (currentEmail) params.set('email', currentEmail);
    params.set('callbackUrl', callbackUrl);
    const utmSource = searchParams.get('utm_source');
    if (utmSource) params.set('utm_source', utmSource);
    const referral = searchParams.get('referral');
    if (referral) params.set('referral', referral);
    void trackLoginOrSignupClicked({ spm: 'signin.go_to_signup.click' }).finally(() => {
      navigate(`/signup?${params.toString()}`);
    });
  };

  // Fire the password-reset email. Returns true on success. Shared by the
  // "forgot password" entry and the resend action on the sent screen.
  const dispatchPasswordReset = async (targetEmail: string): Promise<boolean> => {
    if (sending) return false;
    setSending(true);
    try {
      // The better-auth client resolves with `{ data, error }` instead of
      // throwing, so a failed send would otherwise land on the "email sent" screen.
      const { error } = await requestPasswordReset({
        email: targetEmail,
        redirectTo: `/reset-password?email=${encodeURIComponent(targetEmail)}`,
      });
      if (error) throw error;
      return true;
    } catch {
      toast.error(t('betterAuth.signin.forgotPasswordError'));
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email || sending) return;
    const ok = await dispatchPasswordReset(email);
    if (!ok) return;
    setSentInfo({ email, type: 'resetPassword' });
    setStep('emailSent');
  };

  const handleResendEmail = async () => {
    if (!sentInfo || sending) return;
    const ok =
      sentInfo.type === 'magicLink'
        ? await handleSendMagicLink(sentInfo.email)
        : await dispatchPasswordReset(sentInfo.email);
    if (ok) toast.success(t('betterAuth.signin.emailSent.resent'));
  };

  // "Use a different email" — always drop back to the email entry so the label
  // matches the action (returning to the password step would keep the same email).
  const handleBackFromSent = () => {
    setSentInfo(null);
    handleBackToEmail();
  };

  const resolvedProviders = enableBusinessFeatures ? ssoProviders : oAuthSSOProviders;

  return {
    agreementChecked,
    continueWithAgreement,
    disableEmailPassword,
    disableSignUp,
    email,
    form,
    handleBackFromSent,
    handleBackToEmail,
    handleCheckUser,
    handleForgotPassword,
    handleGoToPhone,
    handleGoToSignup,
    handleResendEmail,
    handleResendPhoneOtp,
    handleSendPhoneOtp,
    handleSignIn,
    handleSocialSignIn,
    handleVerifyPhoneOtp,
    isSocialOnly,
    loading,
    oAuthSSOProviders: resolvedProviders,
    otpForm,
    phoneDisplay: formatIranianPhoneForDisplay(phoneE164),
    phoneForm,
    resending,
    sending,
    sentInfo,
    serverConfigInit: enableBusinessFeatures ? true : serverConfigInit,
    sessionExpired,
    setAgreementChecked,
    socialLoading,
    step,
  };
};
