'use client';

import { APP_SHOTS } from './const';
import { styles } from './style';

export const DesktopScene = () => (
  <div className={styles.stage}>
    <img alt="" className={styles.desktopShot} loading="lazy" src={APP_SHOTS.desktop} />
  </div>
);

export const MobileScene = () => (
  <div className={styles.mobileStage}>
    <div className={styles.phone}>
      <img alt="" className={styles.phoneShot} loading="lazy" src={APP_SHOTS.mobile} />
    </div>
  </div>
);
