'use client';

import '@lobehub/ui/theme.css';
import '@lobehub/ui/global.css';
import '@lobehub/ui/style.css';
import '@/styles/global.css';

import { ConfigProvider, FontLoader } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { domMax, LazyMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { memo, type PropsWithChildren, useEffect } from 'react';

import { useIsDark } from '@/hooks/useIsDark';
import { useLocaleThemeFont } from '@/hooks/useLocaleThemeFont';
import { useUILocale } from '@/hooks/useUILocale';
import Image from '@/libs/next/Image';
import Link from '@/libs/next/Link';
import { sx } from '@/styles/sx';

/** Full-viewport panel surface — no darker colorBgLayout header/footer bands. */
const styles = stylex.create({
  root: {
    backgroundColor: cssVar.colorBgContainer,
    height: '100%',
    minHeight: '100dvh',
    width: '100%',
  },
});

const ControlPlaneTheme = memo<PropsWithChildren>(({ children }) => {
  const isDark = useIsDark();
  const appearance = isDark ? 'dark' : 'light';
  const { fontFamily, fontURL } = useLocaleThemeFont();
  const ui = useUILocale();

  useEffect(() => {
    const { style } = document.documentElement;
    if (fontFamily) style.setProperty('--lobe-font-family', fontFamily);
    else style.removeProperty('--lobe-font-family');
  }, [fontFamily]);

  useEffect(() => {
    const apply = () => {
      const el = document.querySelector('.control-plane-layout');
      const bg = el ? getComputedStyle(el).backgroundColor : '';
      if (!bg || bg === 'rgba(0, 0, 0, 0)') return;
      document.documentElement.style.backgroundColor = bg;
      document.body.style.backgroundColor = bg;
      const root = document.getElementById('root');
      if (root) root.style.backgroundColor = bg;
    };
    apply();
    const id = requestAnimationFrame(apply);
    return () => {
      cancelAnimationFrame(id);
      document.documentElement.style.backgroundColor = '';
      document.body.style.backgroundColor = '';
      const root = document.getElementById('root');
      if (root) root.style.backgroundColor = '';
    };
  }, [appearance]);

  return (
    <div {...sx(styles.root, 'control-plane-layout')}>
      {!!fontURL && <FontLoader url={fontURL} />}
      <ConfigProvider
        {...ui}
        enableCustomFonts={false}
        motion={m}
        config={{
          aAs: Link,
          imgAs: Image,
          imgUnoptimized: true,
          proxy: undefined,
        }}
      >
        <LazyMotion features={domMax}>{children}</LazyMotion>
      </ConfigProvider>
    </div>
  );
});

ControlPlaneTheme.displayName = 'ControlPlaneTheme';

export default ControlPlaneTheme;
