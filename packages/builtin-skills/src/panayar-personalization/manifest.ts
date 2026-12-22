import {
  BRANDING_INBOX_NAME,
  BRANDING_INBOX_NAME_FA,
  BRANDING_NAME,
  BRANDING_NAME_FA,
} from '@lobechat/business-const';
import type { BuiltinSkillManifest } from '@lobechat/types';

export const PanayarPersonalizationIdentifier = 'panayar-personalization';

export const PanayarPersonalizationManifest: BuiltinSkillManifest = {
  avatar: '✨',
  description: `Tailor ${BRANDING_NAME} (${BRANDING_NAME_FA}) feature, assistant, and skill recommendations to the user's job, field, and daily workflow. ACTIVATE on the first message when the user asks open-ended product discovery or onboarding questions — such as "what is ${BRANDING_NAME} useful for?", "what can ${BRANDING_NAME} do?", "how can you help me?", "where should I start?", "which assistant or features fit my work?", "I'm a [profession], how can ${BRANDING_NAME} help me?", or asks to personalize ${BRANDING_INBOX_NAME} (including Persian equivalents like «${BRANDING_NAME_FA} به چه دردی می‌خوره؟», «با ${BRANDING_NAME_FA} چیکار می‌تونم بکنم؟», «از کجا شروع کنم؟», «برای کار من چه کاربردی داری؟», «کدوم دستیار برام مناسبه؟», «${BRANDING_INBOX_NAME_FA} رو برام شخصی‌سازی کن»). DO NOT activate for simple greetings ("hi", "سلام"), basic identity questions ("who are you?", "اسمت چیه؟"), concrete work tasks (writing, translating, coding, summarizing, generating media), or specific Settings, wallet, billing, or troubleshooting how-to questions.`,
  identifier: PanayarPersonalizationIdentifier,
  name: 'panayar-personalization',
  source: 'builtin',
};
