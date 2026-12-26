import { CLASSIC_ONBOARDING_MAX_STEP } from '@lobechat/types';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ClassicOnboardingPage from './index';

const metrics = vi.hoisted(() => ({
  trackOnboardingStepCompleted: vi.fn(),
  trackOnboardingStepViewed: vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  commonStepsCompleted: true,
  currentStep: 1,
  goToNextStep: vi.fn(),
  goToPreviousStep: vi.fn(),
  isUserStateInit: true,
  setOnboardingStep: vi.fn(),
}));

vi.mock('@/components/Loading/BrandTextLoading', () => ({
  default: ({ debugId }: { debugId: string }) => <div>Loading:{debugId}</div>,
}));

vi.mock('@/hooks/useOnboardingAgentTemplates', () => ({
  useOnboardingAgentTemplates: vi.fn(),
}));

vi.mock('@/features/Onboarding/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/features/Onboarding/steps/PanayarStep', () => ({
  default: ({ onBack }: { onBack: () => void }) => (
    <div>
      PanayarStep
      <button type="button" onClick={onBack}>
        panayar-back
      </button>
    </div>
  ),
}));

vi.mock('@/features/Onboarding/steps/FullNameStep', () => ({
  default: ({ onBack, onNext }: { onBack: () => void; onNext: () => void }) => (
    <div>
      FullNameStep
      <button type="button" onClick={onBack}>
        full-name-back
      </button>
      <button type="button" onClick={onNext}>
        full-name-next
      </button>
    </div>
  ),
}));

vi.mock('@/features/Onboarding/steps/InterestsStep', () => ({
  default: ({ onBack, onNext }: { onBack: () => void; onNext: () => void }) => (
    <div>
      InterestsStep
      <button type="button" onClick={onBack}>
        interests-back
      </button>
      <button type="button" onClick={onNext}>
        interests-next
      </button>
    </div>
  ),
}));

vi.mock('@/services/onboardingMetrics', () => ({
  trackOnboardingStepCompleted: metrics.trackOnboardingStepCompleted,
  trackOnboardingStepViewed: metrics.trackOnboardingStepViewed,
}));

vi.mock('@/store/user', () => ({
  useUserStore: <T,>(
    selector: (state: {
      commonStepsCompleted: boolean;
      currentStep: number;
      goToNextStep: () => void;
      goToPreviousStep: () => void;
      isUserStateInit: boolean;
      setOnboardingStep: (step: number) => void;
    }) => T,
  ) =>
    selector({
      commonStepsCompleted: mocks.commonStepsCompleted,
      currentStep: mocks.currentStep,
      goToNextStep: mocks.goToNextStep,
      goToPreviousStep: mocks.goToPreviousStep,
      isUserStateInit: mocks.isUserStateInit,
      setOnboardingStep: mocks.setOnboardingStep,
    }),
}));

vi.mock('@/store/user/selectors', () => ({
  onboardingSelectors: {
    commonStepsCompleted: (s: { commonStepsCompleted: boolean }) => s.commonStepsCompleted,
    currentStep: (s: { currentStep: number }) => s.currentStep,
  },
}));

const renderClassic = () =>
  render(
    <MemoryRouter initialEntries={['/onboarding/classic']}>
      <ClassicOnboardingPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  mocks.commonStepsCompleted = true;
  mocks.currentStep = 1;
  mocks.goToNextStep.mockReset();
  mocks.goToPreviousStep.mockReset();
  mocks.isUserStateInit = true;
  mocks.setOnboardingStep.mockReset();
  metrics.trackOnboardingStepCompleted.mockReset();
  metrics.trackOnboardingStepViewed.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('ClassicOnboardingPage', () => {
  it('tracks the current classic step view', async () => {
    renderClassic();

    await waitFor(() =>
      expect(metrics.trackOnboardingStepViewed).toHaveBeenCalledWith({
        flow: 'classic',
        step: 'fullname',
        stepIndex: 1,
      }),
    );
  });

  it('tracks FullName completion before moving forward', () => {
    renderClassic();
    fireEvent.click(screen.getByText('full-name-next'));

    expect(metrics.trackOnboardingStepCompleted).toHaveBeenCalledWith({
      flow: 'classic',
      step: 'fullname',
      stepIndex: 1,
    });
    expect(mocks.goToNextStep).toHaveBeenCalledTimes(1);
  });

  it('advances directly from Interests to the final Panayar step', () => {
    mocks.currentStep = 2;

    renderClassic();
    fireEvent.click(screen.getByText('interests-next'));

    expect(metrics.trackOnboardingStepCompleted).toHaveBeenCalledWith({
      flow: 'classic',
      step: 'interests',
      stepIndex: 2,
    });
    expect(mocks.goToNextStep).toHaveBeenCalledTimes(1);
  });

  it('navigates back from the Panayar step to Interests', () => {
    mocks.currentStep = CLASSIC_ONBOARDING_MAX_STEP;

    renderClassic();
    expect(screen.getByText('PanayarStep')).toBeInTheDocument();
    fireEvent.click(screen.getByText('panayar-back'));

    expect(mocks.goToPreviousStep).toHaveBeenCalledTimes(1);
  });

  it('remaps a legacy out-of-range persisted step onto Panayar', async () => {
    mocks.currentStep = CLASSIC_ONBOARDING_MAX_STEP + 1;

    renderClassic();

    expect(screen.getByText('PanayarStep')).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.setOnboardingStep).toHaveBeenCalledWith(CLASSIC_ONBOARDING_MAX_STEP),
    );
  });

  it('leaves an in-range persisted step untouched', () => {
    mocks.currentStep = CLASSIC_ONBOARDING_MAX_STEP;

    renderClassic();

    expect(screen.getByText('PanayarStep')).toBeInTheDocument();
    expect(mocks.setOnboardingStep).not.toHaveBeenCalled();
  });
});
