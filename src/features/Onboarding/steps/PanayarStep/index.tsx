'use client';

import { getLocalizedBrandingInboxName, getLocalizedBrandingName } from '@lobechat/business-const';
import { isInterestAreaKey } from '@lobechat/const';
import { Button, copyToClipboard, Flexbox, Icon, Text, toast } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { ArrowUpIcon, Clock3Icon, SparklesIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { PanaChatMark } from '@/components/Branding/ProductLogo/PanaChatMark';
import { useIsDark } from '@/hooks/useIsDark';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useOnboardingAgentTemplates } from '@/hooks/useOnboardingAgentTemplates';
import { installMarketplaceAgents } from '@/services/installMarketplaceAgents';
import {
  trackOnboardingCompleted,
  trackOnboardingPanayarDiscoveryAnswered,
  trackOnboardingPanayarPromptCopied,
  trackOnboardingPanayarPromptGenerated,
  trackOnboardingPanayarSkipUnlocked,
  trackOnboardingStepCompleted,
} from '@/services/onboardingMetrics';
import { useAiInfraStore } from '@/store/aiInfra';
import { serverConfigSelectors, useServerConfigStore } from '@/store/serverConfig';
import { useUserStore } from '@/store/user';
import {
  authSelectors,
  settingsSelectors,
  userProfileSelectors,
} from '@/store/user/selectors';
import { resolvePostOnboardingTargetUrl } from '@/utils/onboardingRedirect';

import OnboardingBackButton from '../OnboardingBackButton';
import { writePanayarHandoff } from './handoff';
import { PANAYAR_FOLLOWUP_COUNT, requestPanayarGuidance } from './panayarGuide';
import PanayarPromptCard from './PanayarPromptCard';
import {
  buildPanayarRecommendations,
  type PanayarRecommendationItem,
} from './recommendations';
import { styles } from './style';
import type {
  PanayarChatMessage,
  PanayarChatStage,
  PanayarDiscoveryAnswer,
  PanayarDraftSnapshot,
} from './types';
import { clearPanayarSkipUnlockTimer, useSkipUnlockTimer } from './useSkipUnlockTimer';
import { collectVerifiedWorkspaceChatModels } from './workspaceModels';

const DRAFT_STORAGE_KEY = 'panayar-onboarding-chat-draft-v2';
const TYPING_DELAY_MS = 480;
const COPY_RESET_MS = 2200;

const readDraft = (): PanayarDraftSnapshot | null => {
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PanayarDraftSnapshot;
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.messages) ? parsed : null;
  } catch {
    return null;
  }
};

const writeDraft = (draft: PanayarDraftSnapshot): void => {
  try {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage errors in restricted modes
  }
};

export const clearPanayarOnboardingDraft = (): void => {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
};

const makeId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

interface PanayarStepProps {
  onBack: () => void;
}

const PanayarStep = ({ onBack }: PanayarStepProps) => {
  const { t, i18n } = useTranslation('onboarding');
  const navigate = useNavigate();
  const isDark = useIsDark();
  const isMobile = useIsMobile();
  const skipHintId = useId();

  const mountTimeRef = useRef<number>(Date.now());
  const abortControllerRef = useRef<AbortController | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const copyCountRef = useRef(0);
  const finishingRef = useRef(false);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const brandName = getLocalizedBrandingName(i18n.language);
  const guideName = getLocalizedBrandingInboxName(i18n.language);

  const fullName = useUserStore(userProfileSelectors.fullName);
  const interests = useUserStore(userProfileSelectors.interests);
  const isLogin = useUserStore(authSelectors.isLogin);
  const defaultAgentConfig = useUserStore(settingsSelectors.defaultAgentConfig);
  const finishOnboarding = useUserStore((s) => s.finishOnboarding);
  const enableComposio = useServerConfigStore(serverConfigSelectors.enableComposio);

  const useFetchAiProviderRuntimeState = useAiInfraStore((s) => s.useFetchAiProviderRuntimeState);
  useFetchAiProviderRuntimeState(isLogin);
  const enabledChatModelList = useAiInfraStore((s) => s.enabledChatModelList);
  const enabledAiModels = useAiInfraStore((s) => s.enabledAiModels);

  const { data: marketplaceTemplates = [] } = useOnboardingAgentTemplates(true);

  const verifiedModels = useMemo(
    () => collectVerifiedWorkspaceChatModels(enabledChatModelList, enabledAiModels),
    [enabledChatModelList, enabledAiModels],
  );

  const interestKeys = useMemo(
    () => interests.filter((item) => isInterestAreaKey(item)),
    [interests],
  );
  const stepSentence = useMemo(
    () => interests.filter((item) => !isInterestAreaKey(item)).join(' ').trim(),
    [interests],
  );
  const contextFingerprint = useMemo(
    () => `${i18n.language}|${interests.join(',')}`,
    [i18n.language, interests],
  );

  const buildContextSummary = useCallback(
    (extraSentence = '') => {
      const sentence = (extraSentence || stepSentence).trim();
      const labels = interestKeys.map((key) => t(`interests.area.${key}` as any));
      const sep = i18n.language?.startsWith('fa') ? '، ' : ', ';
      if (sentence && labels.length > 0) {
        const clipped = sentence.length > 44 ? `${sentence.slice(0, 44)}…` : sentence;
        return `${labels.slice(0, 2).join(sep)} — ${clipped}`;
      }
      if (sentence) return sentence.length > 60 ? `${sentence.slice(0, 60)}…` : sentence;
      return labels.slice(0, 3).join(sep);
    },
    [i18n.language, interestKeys, stepSentence, t],
  );

  const buildMainOptInMessage = useCallback(
    (ctxSummary: string, isAfterFill = false): PanayarChatMessage => {
      const trimmedName = fullName?.trim();
      const text = isAfterFill
        ? t('panayar.chat.afterFillOptIn', { appName: brandName, context: ctxSummary })
        : ctxSummary
          ? trimmedName
            ? t('panayar.chat.greetingWithContextAndName', {
                appName: brandName,
                context: ctxSummary,
                guideName,
                name: trimmedName,
              })
            : t('panayar.chat.greetingWithContext', {
                appName: brandName,
                context: ctxSummary,
                guideName,
              })
          : trimmedName
            ? t('panayar.chat.greetingNoContextWithName', {
                appName: brandName,
                guideName,
                name: trimmedName,
              })
            : t('panayar.chat.greetingNoContext', { appName: brandName, guideName });

      return {
        choicePair: [
          { id: 'opt-yes', kind: 'yes', label: t('panayar.chat.optYes') },
          { id: 'opt-no', kind: 'no', label: t('panayar.chat.optNo') },
        ],
        id: makeId('optin'),
        role: 'assistant',
        text,
        timeCue: t('panayar.chat.timeCueOptIn'),
        wave: !isAfterFill,
      };
    },
    [brandName, fullName, guideName, t],
  );

  const buildEmptyOptInMessage = useCallback((): PanayarChatMessage => {
    const trimmedName = fullName?.trim();
    return {
      choicePair: [
        { id: 'fill-yes', kind: 'yes', label: t('panayar.chat.emptyYes') },
        { id: 'fill-skip', kind: 'no', label: t('panayar.chat.emptySkip'), skipGated: true },
      ],
      id: makeId('empty-optin'),
      role: 'assistant',
      text: trimmedName
        ? t('panayar.chat.greetingEmptyWithName', { guideName, name: trimmedName })
        : t('panayar.chat.greetingEmpty', { guideName }),
      timeCue: t('panayar.chat.timeCueEmpty'),
      wave: true,
    };
  }, [fullName, guideName, t]);

  const initialDraft = useRef<PanayarDraftSnapshot | null>(readDraft());
  const matchingDraft =
    initialDraft.current && initialDraft.current.contextFingerprint === contextFingerprint
      ? initialDraft.current
      : null;

  const hasInitialContext = interestKeys.length > 0 || stepSentence.length > 0;

  const [stage, setStage] = useState<PanayarChatStage>(
    () => matchingDraft?.stage ?? (hasInitialContext ? 'optin' : 'empty-optin'),
  );
  const [messages, setMessages] = useState<PanayarChatMessage[]>(() => {
    if (matchingDraft && matchingDraft.messages.length > 0) return matchingDraft.messages;
    return [
      hasInitialContext
        ? buildMainOptInMessage(buildContextSummary(), false)
        : buildEmptyOptInMessage(),
    ];
  });
  const [answers, setAnswers] = useState<string[]>(() => matchingDraft?.answers ?? []);
  const [filledSentence, setFilledSentence] = useState<string>(
    () => matchingDraft?.filledSentence ?? '',
  );
  const [generatedPrompt, setGeneratedPrompt] = useState<string>(
    () => matchingDraft?.generatedPrompt ?? '',
  );
  const [addedRecIds, setAddedRecIds] = useState<string[]>(() => matchingDraft?.addedRecIds ?? []);
  const [composerText, setComposerText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [srAnnouncement, setSrAnnouncement] = useState('');

  const handleSkipUnlocked = useCallback(
    (unlockMs: number) => {
      trackOnboardingPanayarSkipUnlocked({ unlockMs });
      setSrAnnouncement(t('panayar.skip.unlockedAnnouncement'));
    },
    [t],
  );

  const { isLocked: isSkipLocked, remainingSeconds: skipRemainingSeconds } = useSkipUnlockTimer({
    onUnlocked: handleSkipUnlocked,
  });

  useEffect(() => {
    writeDraft({
      addedRecIds,
      answers,
      contextFingerprint,
      filledSentence,
      generatedPrompt,
      messages,
      stage,
    });
  }, [addedRecIds, answers, contextFingerprint, filledSentence, generatedPrompt, messages, stage]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const scrollFeedToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      if (feedRef.current) {
        feedRef.current.scrollTop = feedRef.current.scrollHeight;
      }
    });
  }, []);

  const recommendations = useMemo(
    () =>
      buildPanayarRecommendations({
        answers,
        connectionsEnabled: Boolean(enableComposio),
        interests: [...interests, filledSentence].filter(Boolean),
        templates: marketplaceTemplates,
      }),
    [answers, enableComposio, filledSentence, interests, marketplaceTemplates],
  );

  const completeOnboarding = useCallback(
    async (mode: 'find_panayar' | 'use_prompt', promptToUse?: string) => {
      if (finishingRef.current) return;
      finishingRef.current = true;
      setIsFinishing(true);
      abortControllerRef.current?.abort();

      try {
        if (mode === 'use_prompt') {
          const templateIds = recommendations
            .filter((item) => item.kind === 'agent' && item.templateId && addedRecIds.includes(item.id))
            .map((item) => item.templateId as string);

          if (templateIds.length > 0) {
            try {
              await installMarketplaceAgents(templateIds);
            } catch (err) {
              console.error('[PanayarStep] optional agent install failed', err);
            }
          }

          const savedConnections = recommendations
            .filter((item) => item.kind === 'connection' && addedRecIds.includes(item.id))
            .map((item) => item.titleOverride || t(item.titleKey as any));

          writePanayarHandoff({
            followUpTask: answers[1],
            mode: 'use_prompt',
            prompt: promptToUse || generatedPrompt,
            savedConnections,
          });
        } else {
          writePanayarHandoff({ mode: 'find_panayar' });
        }

        await finishOnboarding();
        clearPanayarSkipUnlockTimer();
        clearPanayarOnboardingDraft();

        const skipped = mode === 'find_panayar';
        trackOnboardingStepCompleted({
          action: skipped ? 'skip' : copied ? 'completed_copied' : 'completed_use_prompt',
          flow: 'classic',
          followUpCount: answers.length,
          path: skipped ? 'none' : 'discovery',
          skipped,
          step: 'panayar',
          stepIndex: 3,
          timeOnStepMs: Date.now() - mountTimeRef.current,
        });

        const targetUrl = resolvePostOnboardingTargetUrl();
        trackOnboardingCompleted({
          flow: 'classic',
          panayarPromptCopied: copied,
          skipped,
          targetUrl,
        });
        navigate(targetUrl);
      } catch {
        finishingRef.current = false;
        setIsFinishing(false);
        toast.error(t('panayar.finishFailed'));
      }
    },
    [
      addedRecIds,
      answers,
      copied,
      finishOnboarding,
      generatedPrompt,
      navigate,
      recommendations,
      t,
    ],
  );

  const enqueueAssistantMessage = useCallback(
    (buildMessage: () => PanayarChatMessage) => {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      setIsTyping(true);
      scrollFeedToBottom();

      typingTimerRef.current = window.setTimeout(() => {
        setIsTyping(false);
        setMessages((prev) => [...prev, buildMessage()]);
        scrollFeedToBottom();
      }, TYPING_DELAY_MS);
    },
    [scrollFeedToBottom],
  );

  const generateFinalPrompt = useCallback(
    async (finalAnswers: string[], effectiveSentence: string) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const startedAt = Date.now();
      setIsTyping(true);
      scrollFeedToBottom();

      const structuredAnswers: PanayarDiscoveryAnswer[] = [
        { answer: finalAnswers[0] ?? '', question: t('panayar.chat.q1Short') },
        { answer: finalAnswers[1] ?? '', question: t('panayar.chat.q2Short') },
        { answer: finalAnswers[2] ?? '', question: t('panayar.chat.q3Short') },
      ];

      try {
        const result = await requestPanayarGuidance({
          answers: structuredAnswers,
          interests,
          locale: i18n.language || 'fa-IR',
          preferredModel: defaultAgentConfig?.model,
          preferredProvider: defaultAgentConfig?.provider,
          signal: controller.signal,
          userSentence: effectiveSentence,
          verifiedModels,
        });

        if (controller.signal.aborted) return;

        setIsTyping(false);
        setStage('ready');
        setGeneratedPrompt(result.tailoredPrompt);
        setCopied(false);

        setMessages((prev) => [
          ...prev,
          {
            id: makeId('result'),
            result: {
              answers: finalAnswers,
              prompt: result.tailoredPrompt,
              workExample: result.workExample,
            },
            role: 'assistant',
            text: t('panayar.chat.resultIntro', {
              role: finalAnswers[0] || '',
              task: finalAnswers[1] || '',
            }),
          },
        ]);
        scrollFeedToBottom();

        trackOnboardingPanayarPromptGenerated({
          durationMs: Date.now() - startedAt,
          followUpCount: finalAnswers.length,
          modelVerificationStatus: verifiedModels.length > 0 ? 'verified' : 'unverified',
          path: 'discovery',
          recommendedSection: 'home',
        });
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
        setIsTyping(false);
      }
    },
    [
      defaultAgentConfig?.model,
      defaultAgentConfig?.provider,
      i18n.language,
      interests,
      scrollFeedToBottom,
      t,
      verifiedModels,
    ],
  );

  const handleUserReply = useCallback(
    (rawText: string, optionId?: string, inputMode: 'chip' | 'free_text' = 'free_text') => {
      const text = rawText.trim();
      if (!text || isTyping || isFinishing) return;

      setComposerText('');
      if (composerRef.current) composerRef.current.style.height = '36px';

      setMessages((prev) => [
        ...prev.map((m) =>
          m.chips || m.choicePair ? { ...m, chips: undefined, choicePair: undefined } : m,
        ),
        { id: makeId('user'), role: 'user', text },
      ]);
      scrollFeedToBottom();

      if (stage === 'empty-optin') {
        const isSkip =
          optionId === 'fill-skip' ||
          /^(نه|رد|رد کردن|فعلا رد|فعلاً رد|skip|no|nope|non)[\s!]*$/i.test(text);
        if (isSkip) {
          void completeOnboarding('find_panayar');
          return;
        }
        const isYes =
          optionId === 'fill-yes' ||
          /^(آره|بله|باشه|yes|yeah|sure|ok|oui)[\s!]*$/i.test(text);
        if (isYes) {
          setStage('fill-in');
          enqueueAssistantMessage(() => ({
            chips: [1, 2, 3, 4].map((n) => ({
              id: `fill-${n}`,
              label: t(`panayar.chat.fillInChips.${n}` as any),
            })),
            id: makeId('fill-q'),
            role: 'assistant',
            text: t('panayar.chat.fillInQuestion', { appName: brandName }),
          }));
          return;
        }

        // User typed their context directly in the composer!
        setFilledSentence(text);
        setStage('optin');
        enqueueAssistantMessage(() => buildMainOptInMessage(buildContextSummary(text), true));
        return;
      }

      if (stage === 'fill-in') {
        setFilledSentence(text);
        setStage('optin');
        enqueueAssistantMessage(() => buildMainOptInMessage(buildContextSummary(text), true));
        return;
      }

      if (stage === 'optin') {
        const isNo =
          optionId === 'opt-no' ||
          /^(نه|نخیر|نه ممنون|no|nope|no thanks|non)[\s!]*$/i.test(text);
        if (isNo) {
          void completeOnboarding('find_panayar');
          return;
        }

        const ctx = buildContextSummary(filledSentence);
        setStage('q1');
        enqueueAssistantMessage(() => ({
          badge: t('panayar.chat.qBadge', { current: 1, total: PANAYAR_FOLLOWUP_COUNT }),
          chips: [1, 2, 3, 4].map((n) => ({
            id: `q1-${n}`,
            label: t(`panayar.chat.q1Chips.${n}` as any),
          })),
          id: makeId('q1'),
          role: 'assistant',
          text: ctx
            ? t('panayar.chat.q1WithContext', { context: ctx })
            : t('panayar.chat.q1NoContext'),
        }));
        return;
      }

      if (stage === 'q1') {
        trackOnboardingPanayarDiscoveryAnswered({
          endedEarly: false,
          inputMode,
          questionIndex: 1,
        });
        setAnswers([text]);
        setStage('q2');
        enqueueAssistantMessage(() => ({
          badge: t('panayar.chat.qBadge', { current: 2, total: PANAYAR_FOLLOWUP_COUNT }),
          chips: [1, 2, 3, 4].map((n) => ({
            id: `q2-${n}`,
            label: t(`panayar.chat.q2Chips.${n}` as any),
          })),
          id: makeId('q2'),
          role: 'assistant',
          text: t('panayar.chat.q2', { role: text }),
        }));
        return;
      }

      if (stage === 'q2') {
        trackOnboardingPanayarDiscoveryAnswered({
          endedEarly: false,
          inputMode,
          questionIndex: 2,
        });
        setAnswers((prev) => [prev[0] ?? '', text]);
        setStage('q3');
        enqueueAssistantMessage(() => ({
          badge: t('panayar.chat.qBadge', { current: 3, total: PANAYAR_FOLLOWUP_COUNT }),
          chips: [1, 2, 3, 4].map((n) => ({
            id: `q3-${n}`,
            label: t(`panayar.chat.q3Chips.${n}` as any),
          })),
          id: makeId('q3'),
          role: 'assistant',
          text: t('panayar.chat.q3'),
        }));
        return;
      }

      if (stage === 'q3') {
        trackOnboardingPanayarDiscoveryAnswered({
          endedEarly: false,
          inputMode,
          questionIndex: 3,
        });
        const nextAnswers = [answers[0] ?? '', answers[1] ?? '', text];
        setAnswers(nextAnswers);
        void generateFinalPrompt(nextAnswers, (filledSentence || stepSentence).trim());
        return;
      }

      // User wrote a refinement after ready -> regenerate prompt with updated focus.
      const refinedAnswers = [
        answers[0] || buildContextSummary(filledSentence) || text,
        text,
        answers[2] || t('panayar.chat.q3Chips.1'),
      ];
      setAnswers(refinedAnswers);
      void generateFinalPrompt(refinedAnswers, (filledSentence || stepSentence).trim());
    },
    [
      answers,
      brandName,
      buildContextSummary,
      buildMainOptInMessage,
      completeOnboarding,
      enqueueAssistantMessage,
      filledSentence,
      generateFinalPrompt,
      isFinishing,
      isTyping,
      scrollFeedToBottom,
      stage,
      stepSentence,
      t,
    ],
  );

  // Desktop 1-4 quick option keyboard shortcuts (when not typing in a field).
  useEffect(() => {
    if (isMobile) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!/^[1-4]$/.test(event.key)) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const lastMessage = messages.at(-1);
      const chip = lastMessage?.chips?.[Number(event.key) - 1];
      if (!chip) return;
      event.preventDefault();
      handleUserReply(chip.label, chip.id, 'chip');
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUserReply, isMobile, messages]);

  const handleRestart = useCallback(() => {
    abortControllerRef.current?.abort();
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    setIsTyping(false);
    setAnswers([]);
    setGeneratedPrompt('');
    setCopied(false);

    const hasCtx = hasInitialContext || filledSentence.trim().length > 0;
    if (hasCtx) {
      setStage('optin');
      setMessages([buildMainOptInMessage(buildContextSummary(filledSentence), false)]);
    } else {
      setStage('empty-optin');
      setMessages([buildEmptyOptInMessage()]);
    }
  }, [
    buildContextSummary,
    buildEmptyOptInMessage,
    buildMainOptInMessage,
    filledSentence,
    hasInitialContext,
  ]);

  const handleCopyPrompt = useCallback(
    async (promptToCopy: string) => {
      try {
        await copyToClipboard(promptToCopy);
        copyCountRef.current += 1;
        setCopied(true);
        const msg = t('panayar.result.copiedToast', { appName: brandName });
        setSrAnnouncement(msg);
        toast.success(msg);

        trackOnboardingPanayarPromptCopied({
          copyCount: copyCountRef.current,
          path: 'discovery',
          recommendedSection: 'home',
        });

        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false);
        }, COPY_RESET_MS);
      } catch {
        toast.error(t('panayar.result.copyFailed'));
      }
    },
    [brandName, t],
  );

  const handleToggleRec = useCallback(
    (item: PanayarRecommendationItem) => {
      const title = item.titleOverride || t(item.titleKey as any);
      setAddedRecIds((prev) => {
        const exists = prev.includes(item.id);
        if (exists) {
          toast.success(t('panayar.recommendations.removedToast', { title }));
          return prev.filter((id) => id !== item.id);
        }
        toast.success(
          item.kind === 'connection'
            ? t('panayar.recommendations.savedConnectionToast', { title })
            : t('panayar.recommendations.addedToast', { title }),
        );
        return [...prev, item.id];
      });
    },
    [t],
  );

  const markVariant = isDark ? 'mark-dark' : 'mark-light';

  return (
    <div {...stylex.props(styles.chatRoot)}>
      <span aria-live={'polite'} {...stylex.props(styles.srOnly)}>
        {srAnnouncement}
      </span>

      <div {...stylex.props(styles.chatHeader)}>
        <div {...stylex.props(styles.chatIdentity)}>
          <PanaChatMark size={30} variant={markVariant} />
          <Flexbox gap={2}>
            <Text fontSize={15} weight={700}>
              {guideName}
            </Text>
            <Text fontSize={12} type={'secondary'}>
              {t('panayar.guideRole', { appName: brandName })}
            </Text>
          </Flexbox>
        </div>

        <div {...stylex.props(styles.headerActions)}>
          {(messages.length > 1 || stage === 'ready') && (
            <button type={'button'} {...stylex.props(styles.resetButton)} onClick={handleRestart}>
              {t('panayar.chat.startOver')}
            </button>
          )}
          {!isMobile && (
            <Text fontSize={11} type={'secondary'}>
              {t('panayar.boundaryNote', { guideName })}
            </Text>
          )}
        </div>
      </div>

      <div ref={feedRef} {...stylex.props(styles.chatFeed)}>
        {messages.map((msg) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} {...stylex.props(styles.msgRow, styles.msgRowUser)}>
                <div {...stylex.props(styles.userBubble)}>{msg.text}</div>
              </div>
            );
          }

          return (
            <div key={msg.id} {...stylex.props(styles.msgRow)}>
              <div aria-hidden={'true'} {...stylex.props(styles.avatar)}>
                <PanaChatMark size={20} variant={markVariant} />
              </div>

              <div {...stylex.props(styles.assistantBody)}>
                {msg.badge && <span {...stylex.props(styles.badge)}>{msg.badge}</span>}

                <div>
                  {msg.wave && (
                    <span aria-hidden={'true'} {...stylex.props(styles.wave)}>
                      👋{' '}
                    </span>
                  )}
                  <span>{msg.text}</span>
                </div>

                {msg.choicePair && (
                  <Flexbox gap={6}>
                    <div {...stylex.props(styles.choicePair)}>
                      {msg.choicePair.map((btn) => {
                        const locked = Boolean(btn.skipGated) && isSkipLocked;
                        const label = locked
                          ? t('panayar.skip.locked', { seconds: skipRemainingSeconds })
                          : btn.label;

                        return (
                          <button
                            disabled={locked || isFinishing}
                            key={btn.id}
                            type={'button'}
                            {...stylex.props(
                              styles.choiceBtn,
                              btn.kind === 'yes' ? styles.choiceBtnYes : styles.choiceBtnNo,
                            )}
                            onClick={() => handleUserReply(btn.label, btn.id, 'chip')}
                          >
                            {btn.kind === 'yes' && <Icon icon={SparklesIcon} size={15} />}
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                    {msg.timeCue && (
                      <span {...stylex.props(styles.timeCue)}>
                        <Icon icon={Clock3Icon} size={12} />
                        <span>{msg.timeCue}</span>
                      </span>
                    )}
                  </Flexbox>
                )}

                {msg.chips && (
                  <div {...stylex.props(styles.suggestionsRow)}>
                    {msg.chips.map((chip, idx) => (
                      <button
                        key={chip.id}
                        type={'button'}
                        {...stylex.props(styles.chatPill)}
                        onClick={() => handleUserReply(chip.label, chip.id, 'chip')}
                      >
                        {!isMobile && (
                          <span aria-hidden={'true'} {...stylex.props(styles.kbdHint)}>
                            {idx + 1}
                          </span>
                        )}
                        <span>{chip.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {msg.result && (
                  <PanayarPromptCard
                    addedRecIds={addedRecIds}
                    copied={copied}
                    isFinishing={isFinishing}
                    prompt={msg.result.prompt}
                    recommendations={recommendations}
                    workExample={msg.result.workExample}
                    onCopy={() => void handleCopyPrompt(msg.result!.prompt)}
                    onRestart={handleRestart}
                    onToggleRec={handleToggleRec}
                    onUsePrompt={() => void completeOnboarding('use_prompt', msg.result!.prompt)}
                  />
                )}
              </div>
            </div>
          );
        })}

        {isTyping && (
          <div aria-live={'polite'} {...stylex.props(styles.msgRow)}>
            <div aria-hidden={'true'} {...stylex.props(styles.avatar)}>
              <PanaChatMark size={20} variant={markVariant} />
            </div>
            <div aria-label={t('panayar.generating.title')} {...stylex.props(styles.typingPill)}>
              <span {...stylex.props(styles.typingDot)} />
              <span {...stylex.props(styles.typingDot, styles.typingDotDelay1)} />
              <span {...stylex.props(styles.typingDot, styles.typingDotDelay2)} />
            </div>
          </div>
        )}
      </div>

      <div {...stylex.props(styles.chatDock)}>
        <div {...stylex.props(styles.composerBox)}>
          <textarea
            aria-label={t('panayar.chat.composerPlaceholder')}
            dir={'auto'}
            disabled={isTyping || isFinishing}
            placeholder={t('panayar.chat.composerPlaceholder')}
            ref={composerRef}
            rows={1}
            value={composerText}
            {...stylex.props(styles.composerInput)}
            onChange={(event) => {
              setComposerText(event.target.value);
              const el = event.currentTarget;
              el.style.height = '36px';
              el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                if (composerText.trim()) handleUserReply(composerText, undefined, 'free_text');
              }
            }}
          />
          <Button
            aria-label={t('panayar.customGoal.submit')}
            disabled={!composerText.trim() || isTyping || isFinishing}
            icon={ArrowUpIcon}
            variant={'primary'}
            onClick={() => handleUserReply(composerText, undefined, 'free_text')}
          />
        </div>

        <div {...stylex.props(styles.footer)}>
          <OnboardingBackButton disabled={isFinishing} onClick={onBack} />
          <Flexbox horizontal align={'center'} gap={8}>
            <Button
              aria-describedby={skipHintId}
              disabled={isSkipLocked || isFinishing}
              loading={isFinishing}
              variant={'ghost'}
              {...stylex.props(styles.skipButton)}
              onClick={() => void completeOnboarding('find_panayar')}
            >
              {isSkipLocked
                ? t('panayar.skip.locked', { seconds: skipRemainingSeconds })
                : t('panayar.skip.ready')}
            </Button>
            <span id={skipHintId} {...stylex.props(styles.srOnly)}>
              {isSkipLocked
                ? t('panayar.skip.lockedHint', { seconds: skipRemainingSeconds })
                : t('panayar.skip.ready')}
            </span>
          </Flexbox>
        </div>
      </div>
    </div>
  );
};

export default PanayarStep;
