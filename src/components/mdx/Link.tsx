'use client';

import { isUpstreamLink } from '@lobechat/const/url';
import { type AnchorHTMLAttributes, type FC } from 'react';
import { Link } from 'react-router';

const EXTERNAL_HREF_REGEX = /https?:\/\//;

interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href?: string;
}

const A: FC<LinkProps> = ({ href = '', children, ...props }) => {
  const isOutbound = EXTERNAL_HREF_REGEX.test(href as string);
  if (isUpstreamLink(href)) return children === href ? null : <>{children}</>;

  // External links use native <a> tag
  if (isOutbound) {
    return (
      <a href={href} rel="nofollow noreferrer" target="_blank" {...props}>
        {children}
      </a>
    );
  }

  // Internal links use React Router
  return (
    <Link to={href} {...props}>
      {children}
    </Link>
  );
};

export default A;
