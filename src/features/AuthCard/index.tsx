'use client';

import { cssVar, Flexbox, type FlexboxProps, Text } from '@lobehub/ui';
import { type ReactNode } from 'react';
import { memo } from 'react';

import { isEmbeddedAuth } from '@/features/AuthShell/embedded';

export interface AuthCardProps extends Omit<FlexboxProps, 'title'> {
  /**
   * Center the title and subtitle. Use it when the card sits under a centered
   * header such as an application logo, so the text lines up with it.
   */
  centered?: boolean;
  footer?: ReactNode;
  subtitle?: ReactNode;
  title?: ReactNode;
}

export const AuthCard = memo<AuthCardProps>(
  ({ centered, children, title, subtitle, footer, className, style, ...rest }) => {
    const embedded = isEmbeddedAuth();
    const cardStyle = embedded
      ? style
      : {
          background: cssVar.colorBgElevated,
          border: `1px solid ${cssVar.colorBorderSecondary}`,
          borderRadius: 16,
          boxShadow: cssVar.boxShadowSecondary,
          paddingBlock: '28px 24px',
          paddingInline: 28,
          width: 'min(100%, 420px)',
          ...style,
        };

    return (
      <Flexbox
        className={className}
        gap={embedded ? 16 : 20}
        style={cardStyle}
        width={embedded ? 'min(100%,440px)' : undefined}
        {...rest}
      >
        {(title || subtitle) && (
          <Flexbox align={centered ? 'center' : undefined} gap={8}>
            {title && (
              <Text
                align={centered === false ? undefined : 'center'}
                fontSize={embedded ? 20 : 22}
                style={{ lineHeight: 1.4, margin: 0 }}
                weight={embedded ? 600 : 'bold'}
              >
                {title}
              </Text>
            )}
            {subtitle && (
              <Text
                align={centered === false ? undefined : 'center'}
                fontSize={14}
                style={{ lineHeight: 1.4 }}
                type={'secondary'}
                weight={embedded ? undefined : 500}
              >
                {subtitle}
              </Text>
            )}
          </Flexbox>
        )}
        <Flexbox gap={16}>{children}</Flexbox>
        {footer}
      </Flexbox>
    );
  },
);

export default AuthCard;
