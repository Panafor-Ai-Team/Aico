'use client';

import '@lobehub/ui/theme.css';
import '@lobehub/ui/global.css';
import '@lobehub/ui/style.css';

import { ConfigProvider, FontLoader, ToastHost } from '@lobehub/ui';
import { domMax, LazyMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { memo, type PropsWithChildren, useEffect } from 'react';

import { useLocaleThemeFont } from '@/hooks/useLocaleThemeFont';
import { useUILocale } from '@/hooks/useUILocale';
import Image from '@/libs/next/Image';
import Link from '@/libs/next/Link';

interface AuthThemeLiteProps extends PropsWithChildren {
  // Retained for API compat; external CDN proxy is permanently disabled.
  globalCDN?: boolean;
}

const AuthThemeLite = memo<AuthThemeLiteProps>(({ children }) => {
  const { fontFamily, fontURL } = useLocaleThemeFont();
  const ui = useUILocale();

  useEffect(() => {
    const { style } = document.documentElement;
    if (fontFamily) style.setProperty('--lobe-font-family', fontFamily);
    else style.removeProperty('--lobe-font-family');
  }, [fontFamily]);

  return (
    <ConfigProvider
      {...ui}
      enableCustomFonts={false}
      motion={m}
      config={{
        aAs: Link,
        imgAs: Image,
        imgUnoptimized: true,
        // Self-hosted fonts only: 'unpkg'/npmmirror are unreachable from Iran.
        proxy: undefined,
      }}
    >
      <div className={'auth-layout'} style={{ height: '100%' }}>
        {!!fontURL && <FontLoader url={fontURL} />}
        <LazyMotion features={domMax}>{children}</LazyMotion>
        <ToastHost />
      </div>
    </ConfigProvider>
  );
});

AuthThemeLite.displayName = 'AuthThemeLite';

export default AuthThemeLite;
