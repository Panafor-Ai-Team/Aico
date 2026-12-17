import { type MetadataRoute } from 'next';

const manifest = async (): Promise<MetadataRoute.Manifest> => {
  // Skip heavy module compilation in development
  if (process.env.NODE_ENV === 'development') {
    const { BRANDING_NAME } = await import('@lobechat/business-const');

    return {
      background_color: '#000000',
      description: `${BRANDING_NAME} Development`,
      display: 'standalone',
      icons: [
        {
          sizes: '192x192',
          src: '/app-icons/icon-192x192.png',
          type: 'image/png',
        },
      ],
      name: BRANDING_NAME,
      short_name: BRANDING_NAME,
      start_url: '/',
      theme_color: '#000000',
    };
  }

  const [
    { BRANDING_INSTALL_NAME, BRANDING_LOGO_URL, BRANDING_NAME },
    { kebabCase },
    { manifestModule },
  ] = await Promise.all([
    import('@lobechat/business-const'),
    import('es-toolkit/compat'),
    import('@/libs/metadata/manifest'),
  ]);

  // Next's MetadataRoute.Manifest omits several values the web-app-manifest spec
  // allows (notably display_override: 'tabbed' and cache_busting_mode), so the
  // generated manifest is wider than its type.
  return manifestModule.generate({
    description: `${BRANDING_NAME} is a work-and-lifestyle space to find, build, and collaborate with agent teams that grow with you.`,
    icons: [
      {
        purpose: 'any',
        sizes: '192x192',
        url: '/app-icons/icon-192x192.png',
        version: 3,
      },
      {
        purpose: 'maskable',
        sizes: '192x192',
        url: '/app-icons/icon-192x192.maskable.png',
        version: 3,
      },
      {
        purpose: 'any',
        sizes: '512x512',
        url: '/app-icons/icon-512x512.png',
        version: 3,
      },
      {
        purpose: 'maskable',
        sizes: '512x512',
        url: '/app-icons/icon-512x512.maskable.png',
        version: 3,
      },
    ],
    id: kebabCase(BRANDING_INSTALL_NAME),
    name: BRANDING_NAME,
    screenshots: BRANDING_LOGO_URL
      ? []
      : [
          {
            form_factor: 'narrow',
            url: '/screenshots/shot-1.mobile.png',
          },
          {
            form_factor: 'narrow',
            url: '/screenshots/shot-2.mobile.png',
          },
          {
            form_factor: 'narrow',
            url: '/screenshots/shot-3.mobile.png',
          },
          {
            form_factor: 'narrow',
            url: '/screenshots/shot-4.mobile.png',
          },
          {
            form_factor: 'narrow',
            url: '/screenshots/shot-5.mobile.png',
          },
          {
            form_factor: 'wide',
            url: '/screenshots/shot-1.desktop.png',
          },
          {
            form_factor: 'wide',
            url: '/screenshots/shot-2.desktop.png',
          },
          {
            form_factor: 'wide',
            url: '/screenshots/shot-3.desktop.png',
          },
          {
            form_factor: 'wide',
            url: '/screenshots/shot-4.desktop.png',
          },
          {
            form_factor: 'wide',
            url: '/screenshots/shot-5.desktop.png',
          },
        ],
  }) as MetadataRoute.Manifest;
};

export default manifest;
