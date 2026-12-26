'use client';

import { isInterestAreaKey, normalizeInterestsForStorage } from '@lobechat/const';
import { Block, Button, cssVar, Flexbox, Icon, Text } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { Undo2Icon } from 'lucide-react';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';
import { getTextDirectionFromFirstStrong, resolveAppDirection } from '@/utils/textDirection';

import LobeMessage from '../components/LobeMessage';
import type { InterestAreaKey } from '../config';
import { INTEREST_AREAS } from '../config';
import { styles } from './InterestsStep.style';

const SENTENCE_BASE_HEIGHT = 44;
const SENTENCE_MAX_HEIGHT = 154;

interface InterestsStepProps {
  onBack: () => void;
  onNext: () => void;
}

const InterestsStep = memo<InterestsStepProps>(({ onBack, onNext }) => {
  const { i18n, t } = useTranslation('onboarding');
  const sentenceId = useId();
  const existingInterests = useUserStore(userProfileSelectors.interests);
  const updateInterests = useUserStore((s) => s.updateInterests);

  const normalizedExisting = useMemo(
    () => normalizeInterestsForStorage(existingInterests),
    [existingInterests],
  );

  const [selectedInterests, setSelectedInterests] = useState<string[]>(() =>
    normalizedExisting.filter((item) => isInterestAreaKey(item)),
  );
  const [sentenceInput, setSentenceInput] = useState<string>(() =>
    normalizedExisting.filter((item) => !isInterestAreaKey(item)).join(' '),
  );
  const [isNavigating, setIsNavigating] = useState(false);
  const isNavigatingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const syncTextareaHeight = useCallback((animate: boolean) => {
    const el = textareaRef.current;
    if (!el) return;

    const prevHeight = el.style.height || `${SENTENCE_BASE_HEIGHT}px`;
    el.style.transition = 'none';
    el.style.height = `${SENTENCE_BASE_HEIGHT}px`;

    const measured =
      el.value.length === 0
        ? SENTENCE_BASE_HEIGHT
        : Math.min(Math.max(el.scrollHeight, SENTENCE_BASE_HEIGHT), SENTENCE_MAX_HEIGHT);
    const nextHeight = `${measured}px`;

    if (animate && prevHeight !== nextHeight) {
      el.style.height = prevHeight;
      void el.offsetHeight;
      el.style.transition = '';
      el.style.height = nextHeight;
    } else {
      el.style.height = nextHeight;
      void el.offsetHeight;
      el.style.transition = '';
    }

    el.style.overflowY = el.scrollHeight > SENTENCE_MAX_HEIGHT ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    syncTextareaHeight(false);
  }, [syncTextareaHeight]);

  const areas = useMemo(
    () =>
      INTEREST_AREAS.map((area) => ({
        ...area,
        label: t(`interests.area.${area.key}`),
      })),
    [t],
  );

  const toggleInterest = useCallback((key: InterestAreaKey) => {
    setSelectedInterests((prev) =>
      prev.includes(key) ? prev.filter((i) => i !== key) : [...prev, key],
    );
  }, []);

  const handleNext = useCallback(() => {
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setIsNavigating(true);

    const finalInterests = [...selectedInterests];
    const trimmedSentence = sentenceInput.trim();
    if (trimmedSentence) {
      finalInterests.push(trimmedSentence);
    }

    const uniqueInterests = normalizeInterestsForStorage(finalInterests);

    updateInterests(uniqueInterests);
    onNext();
  }, [selectedInterests, sentenceInput, updateInterests, onNext]);

  const handleBack = useCallback(() => {
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setIsNavigating(true);
    onBack();
  }, [onBack]);

  return (
    <Flexbox gap={16}>
      <LobeMessage
        sentences={[t('interests.title'), t('interests.title2'), t('interests.title3')]}
      />
      <Flexbox horizontal align={'center'} gap={12} wrap={'wrap'}>
        {areas.map((item) => {
          const isSelected = selectedInterests.includes(item.key);
          return (
            <Block
              clickable
              horizontal
              gap={8}
              key={item.key}
              padding={12}
              variant={'outlined'}
              style={
                isSelected
                  ? {
                      background: cssVar.colorFillSecondary,
                      borderColor: cssVar.colorFillSecondary,
                    }
                  : {}
              }
              onClick={() => toggleInterest(item.key)}
            >
              <Icon color={cssVar.colorTextSecondary} icon={item.icon} size={16} />
              <Text fontSize={15} weight={500}>
                {item.label}
              </Text>
            </Block>
          );
        })}
      </Flexbox>

      <div {...stylex.props(styles.sentenceGroup)}>
        <label htmlFor={sentenceId} {...stylex.props(styles.sentenceLabel)}>
          {t('interests.sentenceLabel')}
        </label>
        <textarea
          dir={getTextDirectionFromFirstStrong(sentenceInput) ?? resolveAppDirection(i18n.language)}
          id={sentenceId}
          placeholder={t('interests.sentencePlaceholder')}
          ref={textareaRef}
          rows={1}
          value={sentenceInput}
          {...stylex.props(styles.sentenceInput)}
          onChange={(event) => {
            setSentenceInput(event.target.value);
            syncTextareaHeight(true);
          }}
        />
        <span {...stylex.props(styles.sentenceHint)}>{t('interests.sentenceHint')}</span>
      </div>

      <Flexbox horizontal justify={'space-between'} style={{ marginTop: 24 }}>
        <Button
          disabled={isNavigating}
          icon={Undo2Icon}
          style={{ color: cssVar.colorTextDescription }}
          variant={'ghost'}
          onClick={handleBack}
        >
          {t('back')}
        </Button>
        <Button disabled={isNavigating} variant={'primary'} onClick={handleNext}>
          {t('next')}
        </Button>
      </Flexbox>
    </Flexbox>
  );
});

InterestsStep.displayName = 'InterestsStep';

export default InterestsStep;
