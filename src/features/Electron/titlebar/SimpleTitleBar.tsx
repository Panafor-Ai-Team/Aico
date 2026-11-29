'use client';

import { TITLE_BAR_HEIGHT } from '@lobechat/desktop-bridge';
import { Flexbox } from '@lobehub/ui';
import { cx } from 'antd-style';
import { type FC } from 'react';

import { ProductLogo } from '@/components/Branding/ProductLogo';
import { electronStylish } from '@/styles/electron';
import { getPlatform } from '@/utils/platform';

import { useWatchThemeUpdate } from '../system/useWatchThemeUpdate';
import WinControl, { WINDOW_CONTROL_WIDTH, windowChromeStyles } from './WinControl';

const isLinux = getPlatform() === 'Linux';

/**
 * A simple, minimal TitleBar for Electron windows.
 * Provides draggable area without business logic (navigation, updates, etc.)
 * Use this for secondary windows like onboarding, settings, etc.
 */
const SimpleTitleBar: FC = () => {
  useWatchThemeUpdate();

  return (
    <Flexbox
      horizontal
      align={'center'}
      className={cx(electronStylish.draggable, isLinux && windowChromeStyles.frame)}
      height={TITLE_BAR_HEIGHT}
      justify={isLinux ? 'space-between' : 'center'}
      style={{ minHeight: TITLE_BAR_HEIGHT, padding: '0 12px' }}
      width={'100%'}
    >
      {isLinux && <div style={{ width: WINDOW_CONTROL_WIDTH }} />}
      <div className={windowChromeStyles.localized}>
        <ProductLogo size={16} type={'text'} />
      </div>
      {isLinux && <WinControl />}
    </Flexbox>
  );
};

export default SimpleTitleBar;
