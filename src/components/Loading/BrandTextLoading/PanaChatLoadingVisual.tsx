'use client';

import * as stylex from '@stylexjs/stylex';
import { memo, type ReactNode } from 'react';

import { PanaChatMark } from '@/components/Branding/ProductLogo/PanaChatMark';

const trackSlide = stylex.keyframes({
  '0%': { transform: 'translateX(-115%)' },
  '100%': { transform: 'translateX(265%)' },
});

const surfaceEnter = stylex.keyframes({
  from: { opacity: 0, transform: 'translateY(4px)' },
  to: { opacity: 1, transform: 'translateY(0)' },
});

const styles = stylex.create({
  ambientGlowDark: {
    pointerEvents: 'none',
    position: 'absolute',
    insetBlockStart: '-34px',
    insetInlineStart: '50%',
    transform: 'translateX(-50%)',
    width: '156px',
    height: '156px',
    borderRadius: '50%',
    backgroundImage:
      'radial-gradient(circle, rgba(255, 203, 116, 0.12) 0%, rgba(255, 203, 116, 0.03) 48%, transparent 72%)',
  },
  markWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressBar: {
    position: 'absolute',
    insetBlock: 0,
    insetInlineStart: 0,
    width: '42%',
    borderRadius: '999px',
    animationName: { 'default': trackSlide, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: { 'default': '1.5s', '@media (prefers-reduced-motion: reduce)': '0s' },
    animationTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
    animationIterationCount: 'infinite',
  },
  progressBarDark: {
    backgroundColor: '#FFCB74',
  },
  progressBarLight: {
    backgroundColor: '#111111',
  },
  progressTrack: {
    position: 'relative',
    overflow: 'hidden',
    width: '112px',
    height: '2px',
    marginBlockStart: '16px',
    borderRadius: '999px',
  },
  progressTrackDark: {
    backgroundColor: 'rgba(246, 246, 246, 0.12)',
  },
  progressTrackLight: {
    backgroundColor: 'rgba(17, 17, 17, 0.1)',
  },
  root: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    animationName: { 'default': surfaceEnter, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: { 'default': '0.28s', '@media (prefers-reduced-motion: reduce)': '0s' },
    animationTimingFunction: 'ease-out',
    animationFillMode: 'both',
  },
  wordmark: {
    marginBlockStart: '12px',
    fontSize: '20px',
    fontWeight: 600,
    lineHeight: '26px',
    userSelect: 'none',
  },
  wordmarkDark: {
    color: '#F6F6F6',
  },
  wordmarkLatin: {
    letterSpacing: '-0.025em',
  },
  wordmarkLight: {
    color: '#111111',
  },
});

export interface PanaChatLoadingVisualProps {
  brandName: string;
  children?: ReactNode;
  isDark: boolean;
  isPersian?: boolean;
  markSize?: number;
}

export const PanaChatLoadingVisual = memo<PanaChatLoadingVisualProps>(
  ({ brandName, children, isDark, isPersian = false, markSize = 68 }) => (
    <div {...stylex.props(styles.root)}>
      {isDark && <div aria-hidden {...stylex.props(styles.ambientGlowDark)} />}
      <div {...stylex.props(styles.markWrap)}>
        <PanaChatMark
          animated
          aria-hidden
          size={markSize}
          variant={isDark ? 'mark-dark' : 'mark-light'}
        />
      </div>
      <span
        {...stylex.props(
          styles.wordmark,
          isDark ? styles.wordmarkDark : styles.wordmarkLight,
          !isPersian && styles.wordmarkLatin,
        )}
      >
        {brandName}
      </span>
      <div
        aria-hidden
        dir={'ltr'}
        {...stylex.props(
          styles.progressTrack,
          isDark ? styles.progressTrackDark : styles.progressTrackLight,
        )}
      >
        <div
          {...stylex.props(
            styles.progressBar,
            isDark ? styles.progressBarDark : styles.progressBarLight,
          )}
        />
      </div>
      {children}
    </div>
  ),
);

PanaChatLoadingVisual.displayName = 'PanaChatLoadingVisual';
