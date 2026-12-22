import {
  BRANDING_INBOX_NAME,
  BRANDING_INBOX_NAME_FA,
  BRANDING_NAME,
  BRANDING_NAME_FA,
} from '@lobechat/business-const';
import type { BuiltinSkill } from '@lobechat/types';

import { PanayarPersonalizationIdentifier, PanayarPersonalizationManifest } from './manifest';
import rawContent from './SKILL.md';

export { PanayarPersonalizationIdentifier };

const content = rawContent
  .replaceAll('{{brandingName}}', BRANDING_NAME)
  .replaceAll('{{brandingNameFa}}', BRANDING_NAME_FA)
  .replaceAll('{{inboxName}}', BRANDING_INBOX_NAME)
  .replaceAll('{{inboxNameFa}}', BRANDING_INBOX_NAME_FA);

export const PanayarPersonalizationSkill: BuiltinSkill = {
  ...PanayarPersonalizationManifest,
  content,
};
