'use client';

import { CLASSIC_ONBOARDING_MAX_STEP } from '@lobechat/types';
import { Flexbox } from '@lobehub/ui';
import { memo, useCallback, useEffect, useRef } from 'react';
import { Navigate, useNavigate } from 'react-router';

import Loading from '@/components/Loading/BrandTextLoading';
import OnboardingContainer from '@/features/Onboarding/Layout';
import FullNameStep from '@/features/Onboarding/steps/FullNameStep';
import InterestsStep from '@/features/Onboarding/steps/InterestsStep';
import PanayarStep from '@/features/Onboarding/steps/PanayarStep';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useOnboardingAgentTemplates } from '@/hooks/useOnboardingAgentTemplates';
import { useSingleton } from '@/hooks/useSingleton';
import {
  trackOnboardingStepCompleted,
  trackOnboardingStepViewed,
} from '@/services/onboardingMetrics';
import { useUserStore } from '@/store/user';
import { onboardingSelectors } from '@/store/user/selectors';

import { isLegacyClassicStep, remapLegacyClassicStep } from './legacyStep';

const FULL_NAME_STEP = 1;
const INTERESTS_STEP = 2;
const PANAYAR_STEP = CLASSIC_ONBOARDING_MAX_STEP;

const CLASSIC_STEP_TRACKING = {
  [FULL_NAME_STEP]: { flow: 'classic', step: 'fullname', stepIndex: 1 },
  [INTERESTS_STEP]: { flow: 'classic', step: 'interests', stepIndex: 2 },
  [PANAYAR_STEP]: { flow: 'classic', step: 'panayar', stepIndex: 3 },
} as const;

const getClassicStepTrackingPayload = (step: number) =>
  CLASSIC_STEP_TRACKING[step as keyof typeof CLASSIC_STEP_TRACKING];

const ClassicOnboardingPage = memo(() => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [
    isUserStateInit,
    commonStepsCompleted,
    currentStep,
    goToNextStep,
    goToPreviousStep,
    setOnboardingStep,
  ] = useUserStore((s) => [
    s.isUserStateInit,
    onboardingSelectors.commonStepsCompleted(s),
    onboardingSelectors.currentStep(s),
    s.goToNextStep,
    s.goToPreviousStep,
    s.setOnboardingStep,
  ]);
  const viewedStepKeys = useSingleton(() => new Set<string>());
  const legacyRemappedRef = useRef(false);

  // Warm marketplace templates so Panayar can offer tailored real agent additions.
  useOnboardingAgentTemplates(isUserStateInit && commonStepsCompleted);

  useEffect(() => {
    if (!isUserStateInit || legacyRemappedRef.current) return;
    legacyRemappedRef.current = true;
    if (isLegacyClassicStep(currentStep)) {
      void setOnboardingStep(remapLegacyClassicStep(currentStep));
    }
  }, [currentStep, isUserStateInit, setOnboardingStep]);

  const renderableStep = isLegacyClassicStep(currentStep)
    ? remapLegacyClassicStep(currentStep)
    : currentStep;

  // FullNameStep is the branch's first step, so its back button leaves the
  // branch and re-enters the shared prefix's ResponseLanguageStep (step 2).
  const backToResponseLanguageStep = useCallback(() => {
    navigate('/onboarding?step=2', { replace: true });
  }, [navigate]);

  useEffect(() => {
    if (!isUserStateInit || !commonStepsCompleted) return;

    const payload = getClassicStepTrackingPayload(renderableStep);
    if (!payload || viewedStepKeys.has(payload.step)) return;

    viewedStepKeys.add(payload.step);
    trackOnboardingStepViewed(payload);
  }, [commonStepsCompleted, isUserStateInit, renderableStep, viewedStepKeys]);

  const goToNextStepFromFullName = useCallback(() => {
    trackOnboardingStepCompleted(CLASSIC_STEP_TRACKING[FULL_NAME_STEP]);
    goToNextStep();
  }, [goToNextStep]);

  const goToNextStepFromInterests = useCallback(() => {
    trackOnboardingStepCompleted(CLASSIC_STEP_TRACKING[INTERESTS_STEP]);
    goToNextStep();
  }, [goToNextStep]);

  if (!isUserStateInit) {
    return <Loading debugId="ClassicOnboarding" />;
  }

  if (!commonStepsCompleted) {
    return <Navigate replace to="/onboarding" />;
  }

  const renderStep = () => {
    switch (renderableStep) {
      case FULL_NAME_STEP: {
        return (
          <FullNameStep onBack={backToResponseLanguageStep} onNext={goToNextStepFromFullName} />
        );
      }
      case INTERESTS_STEP: {
        return <InterestsStep onBack={goToPreviousStep} onNext={goToNextStepFromInterests} />;
      }
      case PANAYAR_STEP: {
        return <PanayarStep onBack={goToPreviousStep} />;
      }
      default: {
        return null;
      }
    }
  };

  const contentMaxWidth = renderableStep === PANAYAR_STEP ? 660 : 600;

  return (
    <OnboardingContainer>
      <Flexbox
        gap={24}
        paddingInline={isMobile ? 16 : 0}
        style={{ maxWidth: contentMaxWidth, width: '100%' }}
      >
        {renderStep()}
      </Flexbox>
    </OnboardingContainer>
  );
});

ClassicOnboardingPage.displayName = 'ClassicOnboardingPage';

export default ClassicOnboardingPage;
