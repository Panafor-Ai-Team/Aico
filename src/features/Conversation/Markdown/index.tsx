import { type MarkdownProps } from '@lobehub/ui';
import { Markdown } from '@lobehub/ui';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useUserStore } from '@/store/user';
import { userGeneralSettingsSelectors } from '@/store/user/selectors';
import {
  extractTextFromReactNode,
  getSmartTextDirection,
  resolveAppDirection,
} from '@/utils/textDirection';

import { rehypeSmartDirection } from './plugins/rehypeSmartDirection';

const DEFAULT_REHYPE_PLUGINS: NonNullable<MarkdownProps['rehypePlugins']> = [rehypeSmartDirection];

const MarkdownMessage = memo<MarkdownProps>(
  ({
    children,
    componentProps,
    dir: dirProp,
    rehypePlugins,
    streamAnimationGranularity,
    style,
    animated,
    ...rest
  }) => {
    const { highlighterTheme, mermaidTheme, fontSize } = useUserStore(
      userGeneralSettingsSelectors.config,
    );
    const { i18n } = useTranslation();
    const appDir = resolveAppDirection(i18n.language);

    // Resolve smart message-level direction (stripping code/URLs and handling
    // Persian prose that starts with English terms like "Docker بالا نمیاد"),
    // falling back to the active app direction for neutral-only text so
    // ChatItem's physical `direction: 'ltr'` never overrides Persian fallbacks.
    const autoDir = useMemo(
      () => getSmartTextDirection(extractTextFromReactNode(children)),
      [children],
    );

    const mergedRehypePlugins = useMemo(
      () =>
        rehypePlugins?.length ? [...rehypePlugins, rehypeSmartDirection] : DEFAULT_REHYPE_PLUGINS,
      [rehypePlugins],
    );

    return (
      <Markdown
        fontSize={fontSize}
        variant={'chat'}
        componentProps={{
          ...componentProps,
          highlight: {
            fullFeatured: true,
            theme: highlighterTheme,
            ...componentProps?.highlight,
          },
          mermaid: { fullFeatured: false, theme: mermaidTheme, ...componentProps?.mermaid },
        }}
        {...rest}
        animated={animated}
        dir={dirProp ?? autoDir ?? appDir}
        rehypePlugins={mergedRehypePlugins}
        // Per-character stream spans break Arabic/Persian cursive joining.
        // Default to word granularity whenever fade-in animation is on.
        streamAnimationGranularity={streamAnimationGranularity ?? (animated ? 'word' : undefined)}
        style={{
          unicodeBidi: 'plaintext',
          ...style,
        }}
      >
        {children}
      </Markdown>
    );
  },
);

export default MarkdownMessage;
