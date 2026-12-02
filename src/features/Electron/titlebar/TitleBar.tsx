import { TITLE_BAR_HEIGHT } from '@lobechat/desktop-bridge';
import { Flexbox } from '@lobehub/ui';
import { Divider } from 'antd';
import { createStaticStyles, cx } from 'antd-style';
import { memo } from 'react';

import { electronStylish } from '@/styles/electron';
import { getPlatform } from '@/utils/platform';

import Connection from '../connection/Connection';
import DeviceGateway from '../connection/DeviceGateway';
import { useWatchThemeUpdate } from '../system/useWatchThemeUpdate';
import { UpdateNotification } from '../updater/UpdateNotification';
import { getTitleBarLayoutConfig } from './layout';
import NavigationBar from './NavigationBar';
import TabBar from './TabBar';
import WinControl from './WinControl';

const platform = getPlatform();

const styles = createStaticStyles(({ css }) => ({
  titleBar: css`
    &:dir(rtl) > [data-window-controls] {
      order: -1;
    }
  `,
}));

const TitleBar = memo(({ sidebarHidden = false }: { sidebarHidden?: boolean }) => {
  useWatchThemeUpdate();

  const { padding, showCustomWinControl } = getTitleBarLayoutConfig(platform);

  return (
    <Flexbox
      horizontal
      align={'center'}
      className={cx(electronStylish.draggable, styles.titleBar)}
      height={TITLE_BAR_HEIGHT}
      justify={'space-between'}
      style={{ minHeight: TITLE_BAR_HEIGHT, padding }}
      width={'100%'}
    >
      <NavigationBar sidebarHidden={sidebarHidden} />
      <TabBar />

      <Flexbox horizontal className={electronStylish.nodrag} gap={8}>
        <UpdateNotification />
        <DeviceGateway />
        <Connection />
      </Flexbox>
      {showCustomWinControl && (
        <Flexbox horizontal align="center" data-window-controls="" dir="ltr" gap={4}>
          <Divider orientation="vertical" />
          <WinControl />
        </Flexbox>
      )}
    </Flexbox>
  );
});

export default TitleBar;
