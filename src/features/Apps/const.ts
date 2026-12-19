import { RELEASES_URL } from '@/const/url';

/**
 * QA U04: there is no published fork CLI package on npm; pointing admins at
 * `@lobehub/cli` installs the upstream product. The fork's CLI ships inside
 * the desktop build, so the copy action hands out our releases page instead.
 */
export const CLI_INSTALL_COMMAND = RELEASES_URL;

export const APP_SHOTS = {
  desktop: '/screenshots/shot-1.desktop.png',
  mobile: '/screenshots/shot-1.mobile.png',
};
