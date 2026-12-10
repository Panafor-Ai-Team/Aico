'use client';

import { SignInEmailSentStep } from './SignInEmailSentStep';
import { SignInEmailStep } from './SignInEmailStep';
import { SignInPasswordStep } from './SignInPasswordStep';
import { SignInPhoneStep } from './SignInPhoneStep';
import { useSignIn } from './useSignIn';

const SignIn = () => {
  const {
    agreementChecked,
    continueWithAgreement,
    disableEmailPassword,
    disableSignUp,
    email,
    form,
    handleBackFromSent,
    handleBackToEmail,
    handleForgotPassword,
    handleGoToPhone,
    handleGoToSignup,
    handleResendEmail,
    handleResendPhoneOtp,
    handleSocialSignIn,
    isSocialOnly,
    loading,
    oAuthSSOProviders,
    otpForm,
    phoneDisplay,
    phoneForm,
    resending,
    sending,
    sessionExpired,
    sentInfo,
    serverConfigInit,
    setAgreementChecked,
    socialLoading,
    step,
  } = useSignIn();

  if (step === 'emailSent' && sentInfo)
    return (
      <SignInEmailSentStep
        email={sentInfo.email}
        sending={sending}
        type={sentInfo.type}
        onBack={handleBackFromSent}
        onResend={handleResendEmail}
      />
    );

  if (step === 'phone' || step === 'phoneOtp')
    return (
      <SignInPhoneStep
        agreementChecked={agreementChecked}
        loading={loading}
        otpForm={otpForm}
        phoneDisplay={phoneDisplay}
        phoneForm={phoneForm}
        resending={resending}
        setAgreementChecked={setAgreementChecked}
        step={step}
        onBackToEmail={handleBackToEmail}
        onResend={handleResendPhoneOtp}
      />
    );

  if (step === 'password')
    return (
      <SignInPasswordStep
        email={email}
        forgotLoading={sending}
        form={form as any}
        loading={loading}
        onBackToEmail={handleBackToEmail}
        onForgotPassword={handleForgotPassword}
      />
    );

  return (
    <SignInEmailStep
      agreementChecked={agreementChecked}
      continueWithAgreement={continueWithAgreement}
      disableEmailPassword={disableEmailPassword}
      disableSignUp={disableSignUp}
      form={form as any}
      isSocialOnly={isSocialOnly}
      loading={loading}
      oAuthSSOProviders={oAuthSSOProviders}
      serverConfigInit={serverConfigInit}
      sessionExpired={sessionExpired}
      setAgreementChecked={setAgreementChecked}
      socialLoading={socialLoading}
      onGoToPhone={handleGoToPhone}
      onGoToSignup={handleGoToSignup}
      onResetEmail={handleBackToEmail}
      onSetPassword={handleForgotPassword}
      onSocialSignIn={handleSocialSignIn}
    />
  );
};

export default SignIn;
