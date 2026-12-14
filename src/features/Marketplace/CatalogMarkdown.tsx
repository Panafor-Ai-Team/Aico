import { isUpstreamLink } from '@lobechat/const/url';
import { Markdown } from '@lobehub/ui';
import type { ComponentProps, ReactNode } from 'react';

// Remote catalog prose may include auto-linked URLs as well as Markdown anchors.
const catalogComponents = {
  a: ({ children, href }: { children?: ReactNode; href?: string }) => {
    if (!href || isUpstreamLink(href)) return children === href ? null : <>{children}</>;
    return (
      <a href={href} rel="noopener noreferrer" target="_blank">
        {children}
      </a>
    );
  },
  img: ({ alt, src }: { alt?: string; src?: string | Blob }) =>
    typeof src === 'string' && !isUpstreamLink(src) ? <img alt={alt ?? ''} src={src} /> : null,
};

export const CatalogMarkdown = (props: Omit<ComponentProps<typeof Markdown>, 'components'>) => (
  <Markdown {...props} components={catalogComponents} />
);
