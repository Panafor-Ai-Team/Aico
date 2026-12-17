import {
  BRANDING_LOGO_URL,
  getLocalizedBrandingName,
  isPersianBrandingLocale,
} from '@lobechat/business-const';
import { type IconType } from '@lobehub/icons';
import { type FlexboxProps } from '@lobehub/ui';
import { Flexbox } from '@lobehub/ui';
import { type LobeChatProps } from '@lobehub/ui/brand';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { type ReactNode } from 'react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import Image from '@/libs/next/Image';
import { type ImageProps } from '@/libs/next/Image';

import { PanaChatMark, type PanaChatMarkVariant, resolvePanaChatMarkVariant } from './PanaChatMark';
import { useDocumentDarkTheme } from './useDocumentDarkTheme';

const DEFAULT_PANACHAT_LOGO_URL = '/app-icons/icon-192x192.png';

const styles = stylex.create({ extraTitle: { fontWeight: 300, whiteSpace: 'nowrap' } });

const useBrandName = () => {
  const { i18n } = useTranslation();
  return {
    brandName: getLocalizedBrandingName(i18n.language),
    isPersian: isPersianBrandingLocale(i18n.language),
  };
};

const CustomTextLogo = memo<FlexboxProps & { size: number }>(({ size, style, ...rest }) => {
  const { brandName, isPersian } = useBrandName();

  return (
    <Flexbox
      align={'center'}
      height={size}
      justify={'center'}
      style={{
        fontSize: Math.round(size / 1.45),
        fontWeight: 600,
        letterSpacing: isPersian ? undefined : '-0.02em',
        lineHeight: 1,
        userSelect: 'none',
        ...style,
      }}
      {...rest}
    >
      {brandName}
    </Flexbox>
  );
});

const CustomImageLogo = memo<
  Omit<ImageProps, 'alt' | 'src'> & { size: number; variant?: PanaChatMarkVariant }
>(({ className, size, style, variant, ...rest }) => {
  const { brandName } = useBrandName();
  const isDark = useDocumentDarkTheme();
  const resolvedVariant: PanaChatMarkVariant = variant ?? (isDark ? 'mark-dark' : 'mark-light');

  if (BRANDING_LOGO_URL === DEFAULT_PANACHAT_LOGO_URL) {
    return (
      <PanaChatMark
        aria-label={brandName}
        className={className}
        size={size}
        style={style}
        variant={resolvedVariant}
      />
    );
  }

  return (
    <Image
      alt={brandName}
      className={className}
      height={size}
      src={BRANDING_LOGO_URL}
      style={resolvedVariant === 'mono' ? { filter: 'grayscale(100%)', ...style } : style}
      unoptimized={true}
      width={size}
      {...rest}
    />
  );
});

const Divider: IconType = (({ ref, size = '1em', style, ...rest }) => (
  <svg
    fill="none"
    height={size}
    ref={ref}
    shapeRendering="geometricPrecision"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ flex: 'none', lineHeight: 1, ...style }}
    viewBox="0 0 24 24"
    width={size}
    {...rest}
  >
    <path d="M16.88 3.549L7.12 20.451" />
  </svg>
)) as IconType;

const CustomLogo = memo<LobeChatProps>(({ extra, size = 32, className, style, type, ...rest }) => {
  const isDark = useDocumentDarkTheme();
  const themeVariant = resolvePanaChatMarkVariant(isDark, type);
  let logoComponent: ReactNode;

  switch (type) {
    case '3d':
    case 'flat':
    case 'mono': {
      logoComponent = (
        <CustomImageLogo size={size} style={style} variant={themeVariant} {...rest} />
      );
      break;
    }
    case 'text': {
      logoComponent = <CustomTextLogo size={size} style={style} {...rest} />;
      break;
    }
    case 'combine': {
      logoComponent = (
        <Flexbox horizontal align={'center'} flex={'none'} gap={Math.round(size / 4)} {...rest}>
          <CustomImageLogo size={size} variant={themeVariant} />
          <CustomTextLogo size={size} />
        </Flexbox>
      );
      break;
    }
    default: {
      logoComponent = (
        <CustomImageLogo size={size} style={style} variant={themeVariant} {...rest} />
      );
      break;
    }
  }

  if (!extra) return logoComponent;

  const extraSize = Math.round((size / 3) * 1.9);

  return (
    <Flexbox horizontal align={'center'} className={className} flex={'none'} {...rest}>
      {logoComponent}
      <Divider size={extraSize} style={{ color: cssVar.colorFill }} />
      <div className={stylex.props(styles.extraTitle).className} style={{ fontSize: extraSize }}>
        {extra}
      </div>
    </Flexbox>
  );
});

export default CustomLogo;
