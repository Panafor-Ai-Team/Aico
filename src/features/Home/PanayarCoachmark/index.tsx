'use client';

import { getLocalizedBrandingInboxName, getLocalizedBrandingName } from '@lobechat/business-const';
import { Button, Flexbox, Icon, Text } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { XIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import {
  clearPanayarHandoff,
  type PanayarWorkspaceHandoff,
  peekPanayarHandoff,
} from '@/features/Onboarding/steps/PanayarStep/handoff';
import { collectVerifiedWorkspaceChatModels } from '@/features/Onboarding/steps/PanayarStep/workspaceModels';
import { useAgentStore } from '@/store/agent';
import { agentByIdSelectors, builtinAgentSelectors } from '@/store/agent/selectors';
import { useAiInfraStore } from '@/store/aiInfra';

import { styles } from './style';

interface TargetRect {
  height: number;
  left: number;
  top: number;
  width: number;
}

const HandCircleSvg = ({ height, width }: { height: number; width: number }) => {
  const padX = 10;
  const padY = 8;
  const viewW = Math.max(44, Math.round(width + padX * 2));
  const viewH = Math.max(40, Math.round(height + padY * 2));

  return (
    <svg
      aria-hidden={'true'}
      fill={'none'}
      height={viewH}
      viewBox={`0 0 ${viewW} ${viewH}`}
      width={viewW}
    >
      <path
        d={`M 14 ${viewH * 0.56} C 7 ${viewH * 0.14}, ${viewW * 0.34} 3, ${viewW * 0.56} 5 C ${viewW * 0.88} 7, ${viewW - 5} ${viewH * 0.28}, ${viewW - 7} ${viewH * 0.54} C ${viewW - 9} ${viewH * 0.86}, ${viewW * 0.68} ${viewH - 4}, ${viewW * 0.44} ${viewH - 5} C ${viewW * 0.16} ${viewH - 6}, 5 ${viewH * 0.78}, 16 ${viewH * 0.4}`}
        strokeLinecap={'round'}
        strokeLinejoin={'round'}
        strokeWidth={2.5}
        {...stylex.props(styles.sketchPath)}
      />
    </svg>
  );
};

const CurvedUpArrowSvg = ({ curveSide }: { curveSide: 'left' | 'right' }) => {
  const d =
    curveSide === 'right'
      ? 'M 32 36 C 30 22, 24 12, 20 4 M 12 12 L 20 3 L 29 11'
      : 'M 14 36 C 16 22, 22 12, 26 4 M 17 11 L 26 3 L 34 12';
  return (
    <svg aria-hidden={'true'} fill={'none'} height={38} viewBox={'0 0 46 38'} width={46}>
      <path
        d={d}
        strokeLinecap={'round'}
        strokeLinejoin={'round'}
        strokeWidth={2.6}
        {...stylex.props(styles.sketchPathDelay)}
      />
    </svg>
  );
};

const SidebarArrowSvg = ({ isRtl }: { isRtl: boolean }) => {
  // In RTL, sidebar sits on the right -> curve left-to-right (→) into the sidebar.
  // In LTR, sidebar sits on the left -> curve right-to-left (←) into the sidebar.
  const d = isRtl
    ? 'M 6 36 C 28 40, 56 30, 82 14 M 71 10 L 84 13 L 77 26'
    : 'M 84 36 C 62 40, 34 30, 8 14 M 19 10 L 6 13 L 13 26';
  return (
    <svg aria-hidden={'true'} fill={'none'} height={54} viewBox={'0 0 90 54'} width={90}>
      <path
        d={d}
        strokeLinecap={'round'}
        strokeLinejoin={'round'}
        strokeWidth={2.6}
        {...stylex.props(styles.sketchPathDelay)}
      />
    </svg>
  );
};

const PanayarCoachmark = memo(() => {
  const { t, i18n } = useTranslation('onboarding');
  const { pathname } = useLocation();
  const [handoff, setHandoff] = useState<PanayarWorkspaceHandoff | null>(() => peekPanayarHandoff());
  const [rect, setRect] = useState<TargetRect | null>(null);

  const inboxAgentId = useAgentStore(builtinAgentSelectors.inboxAgentId) ?? '';
  const activeModel = useAgentStore((s) =>
    agentByIdSelectors.getAgentModelById(inboxAgentId)(s),
  );
  const enabledChatModelList = useAiInfraStore((s) => s.enabledChatModelList);
  const enabledAiModels = useAiInfraStore((s) => s.enabledAiModels);

  const verifiedModels = useMemo(
    () => collectVerifiedWorkspaceChatModels(enabledChatModelList, enabledAiModels),
    [enabledChatModelList, enabledAiModels],
  );

  // Check whether an active model is already selected — never auto-select one.
  const isModelUnset = useMemo(() => {
    if (!activeModel) return true;
    if (verifiedModels.length === 0) return true;
    return !verifiedModels.some((m) => m.id === activeModel);
  }, [activeModel, verifiedModels]);

  const dismiss = useCallback(() => {
    clearPanayarHandoff();
    setHandoff(null);
  }, []);

  useEffect(() => {
    setHandoff(peekPanayarHandoff());
  }, [pathname]);

  useEffect(() => {
    if (handoff?.mode === 'use_prompt' && pathname !== '/') {
      dismiss();
    }
  }, [dismiss, handoff?.mode, pathname]);

  const targetSelector = useMemo(() => {
    if (!handoff) return null;
    if (handoff.mode === 'find_panayar') return '[data-panayar-target="sidebar-panayar"]';
    return isModelUnset
      ? '[data-panayar-target="composer-model"]'
      : '[data-panayar-target="composer-send"]';
  }, [handoff, isModelUnset]);

  useEffect(() => {
    if (!handoff || !targetSelector) {
      setRect(null);
      return;
    }

    const measure = () => {
      const el = document.querySelector(targetSelector);
      if (!el) {
        setRect(null);
        return;
      }
      const box = el.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) {
        setRect(null);
        return;
      }
      setRect({
        height: box.height,
        left: box.left,
        top: box.top,
        width: box.width,
      });
    };

    measure();
    const pollId = window.setInterval(measure, 350);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        handoff.mode === 'find_panayar' &&
        target.closest('[data-panayar-target="sidebar-panayar"]')
      ) {
        dismiss();
      }
      if (
        handoff.mode === 'use_prompt' &&
        !isModelUnset &&
        target.closest('[data-panayar-target="composer-send"]')
      ) {
        dismiss();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDown, true);

    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [dismiss, handoff, isModelUnset, targetSelector]);

  if (!handoff || typeof document === 'undefined') return null;

  const isRtl =
    document.documentElement.dir === 'rtl' || i18n.language?.startsWith('fa') || false;
  const brandName = getLocalizedBrandingName(i18n.language);
  const guideName = getLocalizedBrandingInboxName(i18n.language);

  if (handoff.mode === 'find_panayar') {
    const cardLeft = rect
      ? isRtl
        ? Math.max(16, rect.left - 340 - 94)
        : Math.min(window.innerWidth - 356, rect.left + rect.width + 94)
      : undefined;
    const cardTop = rect
      ? Math.max(20, Math.min(window.innerHeight - 220, rect.top - 10))
      : undefined;

    const cardContent = (
      <div role={'dialog'} {...stylex.props(styles.calloutCard)}>
        <Flexbox horizontal align={'center'} justify={'space-between'}>
          <Text fontSize={14} weight={700}>
            {t('panayar.coachmark.findTitle', { guideName })}
          </Text>
          <button
            aria-label={t('panayar.coachmark.dismiss')}
            type={'button'}
            {...stylex.props(styles.dismissIconBtn)}
            onClick={dismiss}
          >
            <Icon icon={XIcon} size={14} />
          </button>
        </Flexbox>
        <Text fontSize={13} type={'secondary'}>
          {t('panayar.coachmark.findDesc', { appName: brandName, guideName })}
        </Text>
        <Flexbox horizontal justify={'flex-end'}>
          <Button size={'small'} variant={'primary'} onClick={dismiss}>
            {t('panayar.coachmark.gotIt')}
          </Button>
        </Flexbox>
      </div>
    );

    return createPortal(
      <>
        {rect && (
          <div
            style={{
              height: rect.height + 16,
              left: rect.left - 10,
              overflow: 'visible',
              pointerEvents: 'none',
              position: 'fixed',
              top: rect.top - 8,
              width: rect.width + 20,
              zIndex: 1099,
            }}
          >
            <HandCircleSvg height={rect.height} width={rect.width} />
          </div>
        )}

        {rect && cardLeft !== undefined && cardTop !== undefined ? (
          <>
            <div
              style={{
                left: isRtl ? rect.left - 94 : rect.left + rect.width + 6,
                overflow: 'visible',
                pointerEvents: 'none',
                position: 'fixed',
                top: rect.top + 2,
                zIndex: 1099,
              }}
            >
              <SidebarArrowSvg isRtl={isRtl} />
            </div>
            <div
              style={{
                left: cardLeft,
                pointerEvents: 'none',
                position: 'fixed',
                top: cardTop,
                zIndex: 1100,
              }}
            >
              {cardContent}
            </div>
          </>
        ) : (
          <div {...stylex.props(styles.calloutFallbackHost)}>{cardContent}</div>
        )}
      </>,
      document.body,
    );
  }

  // mode === 'use_prompt': highlight Model Selector (if unset) or Send button (if set),
  // placed cleanly BELOW the composer so it never overlaps the pre-filled prompt text.
  if (!rect) return null;

  const noteText = isModelUnset
    ? t('panayar.coachmark.pickModelNote')
    : t('panayar.coachmark.sendPromptNote');

  const centerX = rect.left + rect.width / 2;
  const alignRight = centerX > window.innerWidth * 0.55;
  const stackTop = Math.min(window.innerHeight - 96, rect.top + rect.height + 10);
  const stackLeft = alignRight
    ? Math.max(16, rect.left + rect.width - 300)
    : Math.max(16, Math.min(window.innerWidth - 320, rect.left - 8));

  return createPortal(
    <>
      <div
        style={{
          height: rect.height + 16,
          left: rect.left - 10,
          overflow: 'visible',
          pointerEvents: 'none',
          position: 'fixed',
          top: rect.top - 8,
          width: rect.width + 20,
          zIndex: 1099,
        }}
      >
        <HandCircleSvg height={rect.height} width={rect.width} />
      </div>

      <div
        style={{
          left: stackLeft,
          pointerEvents: 'none',
          position: 'fixed',
          top: stackTop,
          zIndex: 1100,
        }}
      >
        <div
          {...stylex.props(
            styles.notePointerStack,
            alignRight ? styles.notePointerStackEnd : styles.notePointerStackStart,
          )}
        >
          <CurvedUpArrowSvg curveSide={alignRight ? 'right' : 'left'} />
          <div role={'status'} {...stylex.props(styles.calloutNote)}>
            <span>{noteText}</span>
            <button
              aria-label={t('panayar.coachmark.dismiss')}
              type={'button'}
              {...stylex.props(styles.dismissIconBtn)}
              onClick={dismiss}
            >
              <Icon icon={XIcon} size={13} />
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
});

PanayarCoachmark.displayName = 'PanayarCoachmark';

export default PanayarCoachmark;
