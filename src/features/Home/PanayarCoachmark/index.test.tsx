import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearPanayarHandoff,
  clearPanayarOnboardingTopicId,
  writePanayarHandoff,
} from '@/features/Onboarding/steps/PanayarStep/handoff';

import PanayarCoachmark from './index';

const mocks = vi.hoisted(() => ({
  activeModel: 'gpt-4.1-mini' as string | undefined,
  inboxAgentId: 'agt-inbox-1',
  navigate: vi.fn(),
  pathname: '/',
}));

vi.mock('react-router', () => ({
  useLocation: () => ({ pathname: mocks.pathname }),
  useNavigate: () => mocks.navigate,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'fa-IR' },
    t: (key: string) => key,
  }),
}));

vi.mock('@/store/agent', () => ({
  useAgentStore: (selector: (s: unknown) => unknown) => selector({}),
}));

vi.mock('@/store/agent/selectors', () => ({
  agentByIdSelectors: {
    getAgentModelById: () => () => mocks.activeModel,
  },
  builtinAgentSelectors: {
    inboxAgentId: () => mocks.inboxAgentId,
  },
}));

vi.mock('@/store/aiInfra', () => ({
  useAiInfraStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      enabledAiModels: [],
      enabledChatModelList: [
        {
          children: [{ abilities: {}, displayName: 'GPT-4.1 mini', id: 'gpt-4.1-mini' }],
          id: 'official',
          name: 'PanaChat',
        },
      ],
    }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  clearPanayarHandoff();
  clearPanayarOnboardingTopicId();
  mocks.activeModel = 'gpt-4.1-mini';
  mocks.pathname = '/';
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('PanayarCoachmark', () => {
  it('anchors a right-sidebar callout beside the circled Panayar row in RTL and opens the saved inbox topic', () => {
    const sidebarTarget = document.createElement('div');
    sidebarTarget.dataset.panayarTarget = 'sidebar-panayar';
    sidebarTarget.getBoundingClientRect = () =>
      ({
        bottom: 292,
        height: 40,
        left: 1180,
        right: 1420,
        toJSON: () => ({}),
        top: 252,
        width: 240,
        x: 1180,
        y: 252,
      }) as DOMRect;
    document.body.append(sidebarTarget);

    writePanayarHandoff({ inboxTopicId: 'topic-onb-99', mode: 'find_panayar' });

    render(<PanayarCoachmark />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // Should render both the hand-drawn circle SVG and the sidebar arrow SVG
    expect(document.querySelectorAll('svg[aria-hidden="true"]').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'panayar.coachmark.openChat' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/agent/agt-inbox-1/topic-onb-99');
  });

  it('highlights the composer Send button when a verified model is selected and Model button when unset', () => {
    const sendBtn = document.createElement('button');
    sendBtn.dataset.panayarTarget = 'composer-send';
    sendBtn.getBoundingClientRect = () =>
      ({
        bottom: 540,
        height: 36,
        left: 340,
        right: 376,
        toJSON: () => ({}),
        top: 504,
        width: 36,
        x: 340,
        y: 504,
      }) as DOMRect;
    document.body.append(sendBtn);

    writePanayarHandoff({ mode: 'use_prompt', prompt: 'Draft captions' });

    const { unmount } = render(<PanayarCoachmark />);
    expect(screen.getByRole('status')).toHaveTextContent('panayar.coachmark.sendPromptNote');
    unmount();

    // Now simulate model unset -> points to composer-model
    mocks.activeModel = undefined;
    const modelBtn = document.createElement('button');
    modelBtn.dataset.panayarTarget = 'composer-model';
    modelBtn.getBoundingClientRect = () =>
      ({
        bottom: 540,
        height: 32,
        left: 480,
        right: 580,
        toJSON: () => ({}),
        top: 508,
        width: 100,
        x: 480,
        y: 508,
      }) as DOMRect;
    document.body.append(modelBtn);

    render(<PanayarCoachmark />);
    expect(screen.getByRole('status')).toHaveTextContent('panayar.coachmark.pickModelNote');
  });
});
