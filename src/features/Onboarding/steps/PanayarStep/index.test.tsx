import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearPanayarHandoff, peekPanayarHandoff } from './handoff';
import PanayarStep, { clearPanayarOnboardingDraft } from './index';
import { clearPanayarSkipUnlockTimer, PANAYAR_SKIP_UNLOCK_MS } from './useSkipUnlockTimer';

const navigate = vi.fn();
const finishOnboarding = vi.fn().mockResolvedValue(undefined);
const copyToClipboard = vi.fn().mockResolvedValue(undefined);
const requestPanayarGuidance = vi.fn();
const useFetchAiProviderRuntimeState = vi.fn();
const installMarketplaceAgents = vi.fn().mockResolvedValue(undefined);

const metrics = vi.hoisted(() => ({
  trackOnboardingCompleted: vi.fn(),
  trackOnboardingPanayarDiscoveryAnswered: vi.fn(),
  trackOnboardingPanayarPromptCopied: vi.fn(),
  trackOnboardingPanayarPromptGenerated: vi.fn(),
  trackOnboardingPanayarSkipUnlocked: vi.fn(),
  trackOnboardingStepCompleted: vi.fn(),
}));

const userState = {
  defaultAgentConfig: { model: 'gpt-4.1-mini', provider: 'official' },
  finishOnboarding,
  fullName: 'سارا',
  interests: ['marketing'] as string[],
  isLogin: true,
};

const aiInfraState = {
  enabledAiModels: [],
  enabledChatModelList: [
    {
      children: [{ abilities: {}, displayName: 'GPT-4.1 mini', id: 'gpt-4.1-mini' }],
      id: 'official',
      name: 'PanaChat',
    },
  ],
  useFetchAiProviderRuntimeState,
};

vi.mock('react-router', () => ({
  useNavigate: () => navigate,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'fa-IR', resolvedLanguage: 'fa-IR' },
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

vi.mock('@/hooks/useIsDark', () => ({
  useIsDark: () => true,
}));

vi.mock('@/hooks/useIsMobile', () => ({
  useIsMobile: () => false,
}));

vi.mock('@/hooks/useOnboardingAgentTemplates', () => ({
  useOnboardingAgentTemplates: () => ({ data: [] }),
}));

vi.mock('@/services/installMarketplaceAgents', () => ({
  installMarketplaceAgents: (...args: unknown[]) => installMarketplaceAgents(...args),
}));

vi.mock('@/store/serverConfig', () => ({
  serverConfigSelectors: {
    enableComposio: () => true,
  },
  useServerConfigStore: (selector: (s: unknown) => unknown) => selector({}),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@lobehub/ui')>();
  return {
    ...actual,
    copyToClipboard: (...args: unknown[]) => copyToClipboard(...args),
    toast: {
      error: vi.fn(),
      success: vi.fn(),
    },
  };
});

vi.mock('@/services/onboardingMetrics', () => ({
  trackOnboardingCompleted: metrics.trackOnboardingCompleted,
  trackOnboardingPanayarDiscoveryAnswered: metrics.trackOnboardingPanayarDiscoveryAnswered,
  trackOnboardingPanayarPromptCopied: metrics.trackOnboardingPanayarPromptCopied,
  trackOnboardingPanayarPromptGenerated: metrics.trackOnboardingPanayarPromptGenerated,
  trackOnboardingPanayarSkipUnlocked: metrics.trackOnboardingPanayarSkipUnlocked,
  trackOnboardingStepCompleted: metrics.trackOnboardingStepCompleted,
}));

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: typeof userState) => unknown) => selector(userState),
}));

vi.mock('@/store/user/selectors', () => ({
  authSelectors: { isLogin: (s: typeof userState) => s.isLogin },
  settingsSelectors: { defaultAgentConfig: (s: typeof userState) => s.defaultAgentConfig },
  userProfileSelectors: {
    fullName: (s: typeof userState) => s.fullName,
    interests: (s: typeof userState) => s.interests,
  },
}));

vi.mock('@/store/aiInfra', () => ({
  useAiInfraStore: (selector: (s: typeof aiInfraState) => unknown) => selector(aiInfraState),
}));

vi.mock('./panayarGuide', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./panayarGuide')>();
  return {
    ...actual,
    requestPanayarGuidance: (...args: unknown[]) => requestPanayarGuidance(...args),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  clearPanayarSkipUnlockTimer();
  clearPanayarOnboardingDraft();
  clearPanayarHandoff();
  userState.interests = ['marketing'];
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('PanayarStep', () => {
  it('shows Skip disabled initially, unlocks after 3s, and saves find_panayar handoff on skip', async () => {
    vi.useFakeTimers();
    render(<PanayarStep onBack={vi.fn()} />);

    const skipButton = screen.getByRole('button', { name: /panayar\.skip\.locked/ });
    expect(skipButton).toBeDisabled();

    await act(async () => {
      vi.advanceTimersByTime(PANAYAR_SKIP_UNLOCK_MS + 300);
    });

    const unlockedSkip = screen.getByRole('button', { name: 'panayar.skip.ready' });
    expect(unlockedSkip).toBeEnabled();
    expect(metrics.trackOnboardingPanayarSkipUnlocked).toHaveBeenCalledWith({
      unlockMs: PANAYAR_SKIP_UNLOCK_MS,
    });

    vi.useRealTimers();
    fireEvent.click(unlockedSkip);

    await waitFor(() => expect(finishOnboarding).toHaveBeenCalledTimes(1));
    expect(peekPanayarHandoff()?.mode).toBe('find_panayar');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('asks fill-in or 3s-gated skip first when user selected no interests or sentence', () => {
    userState.interests = [];
    render(<PanayarStep onBack={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'panayar.chat.emptyYes' })).toBeEnabled();
    const gatedSkipButtons = screen.getAllByRole('button', { name: /panayar\.skip\.locked/ });
    expect(gatedSkipButtons.length).toBeGreaterThanOrEqual(2);
    for (const btn of gatedSkipButtons) {
      expect(btn).toBeDisabled();
    }
  });

  it('runs the Yes -> 3 follow-up questions -> tailored prompt -> Use this prompt handoff flow', async () => {
    vi.useFakeTimers();
    requestPanayarGuidance.mockResolvedValue({
      tailoredPrompt: 'پرامپت آماده برای کمپین',
      workExample: 'نمونه کاربردی کمپین',
    });

    render(<PanayarStep onBack={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'panayar.chat.optYes' }));
    await act(async () => {
      vi.advanceTimersByTime(600);
    });

    fireEvent.click(screen.getByRole('button', { name: /panayar\.chat\.q1Chips\.1/ }));
    await act(async () => {
      vi.advanceTimersByTime(600);
    });

    fireEvent.click(screen.getByRole('button', { name: /panayar\.chat\.q2Chips\.1/ }));
    await act(async () => {
      vi.advanceTimersByTime(600);
    });

    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: /panayar\.chat\.q3Chips\.1/ }));

    await waitFor(() => expect(screen.getByText('پرامپت آماده برای کمپین')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'panayar.result.copy' }));
    await waitFor(() => expect(copyToClipboard).toHaveBeenCalledWith('پرامپت آماده برای کمپین'));

    fireEvent.click(screen.getByRole('button', { name: 'panayar.result.usePrompt' }));
    await waitFor(() => expect(finishOnboarding).toHaveBeenCalledTimes(1));
    expect(peekPanayarHandoff()).toMatchObject({
      mode: 'use_prompt',
      prompt: 'پرامپت آماده برای کمپین',
    });
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('saves find_panayar handoff immediately when clicking No on the opening ask', async () => {
    render(<PanayarStep onBack={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'panayar.chat.optNo' }));

    await waitFor(() => expect(finishOnboarding).toHaveBeenCalledTimes(1));
    expect(peekPanayarHandoff()?.mode).toBe('find_panayar');
    expect(navigate).toHaveBeenCalledWith('/');
  });
});
