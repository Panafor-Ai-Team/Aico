'use client';

import { ModalHost, ToastHost, TooltipGroup } from '@lobehub/ui';
import { memo, type PropsWithChildren } from 'react';

import { DEFAULT_LANG } from '@/const/locale';

import WorkbenchLocale from './WorkbenchLocale';
import WorkbenchTheme from './WorkbenchTheme';

interface WorkbenchShellProps extends PropsWithChildren {
  enableCustomFonts?: boolean;
  locale?: string;
  resources?: Record<string, unknown>;
}

const WorkbenchShell = memo<WorkbenchShellProps>(
  ({ children, enableCustomFonts, resources, locale: localeProp }) => {
    const locale =
      localeProp ??
      (typeof document === 'undefined'
        ? DEFAULT_LANG
        : document.documentElement.lang || DEFAULT_LANG);

    return (
      <WorkbenchLocale defaultLang={locale} resources={resources}>
        <WorkbenchTheme enableCustomFonts={enableCustomFonts}>
          <TooltipGroup layoutAnimation={false}>{children}</TooltipGroup>
          <ModalHost />
          <ToastHost />
        </WorkbenchTheme>
      </WorkbenchLocale>
    );
  },
);

WorkbenchShell.displayName = 'WorkbenchShell';

export default WorkbenchShell;
