import type { PanabotSkill } from './contracts';

export interface DefaultPanabotSkill {
  content: string;
  description: { en: string; fa: string; fr: string };
  name: { en: string; fa: string; fr: string };
  slug: string;
}

export const DEFAULT_PANABOT_SKILLS: readonly DefaultPanabotSkill[] = [
  {
    content: [
      'Follow a structured web research workflow:',
      '1. Gather primary, up-to-date facts using available browser or search tools before summarizing.',
      '2. Cross-check key numbers, dates, and claims across at least two sources when possible.',
      '3. Present a concise executive summary first, followed by a clean comparison table or bulleted breakdown with source URLs.',
      '4. Explicitly note any information that could not be verified.',
    ].join('\n'),
    description: {
      en: 'Research a topic, verify facts, and deliver a cited summary',
      fa: 'تحقیق موضوعی، راستی‌آزمایی منابع و ارائه خلاصه مستند',
      fr: 'Rechercher un sujet, vérifier les faits et fournir une synthèse sourcée',
    },
    name: {
      en: 'Web Research',
      fa: 'تحقیق و گزارش وب',
      fr: 'Recherche web',
    },
    slug: 'web-research',
  },
  {
    content: [
      'Follow a structured file and data analysis workflow:',
      '1. Inspect the attached or referenced workspace files carefully (headers, row counts, edge cases, errors).',
      '2. Compute key metrics, totals, trends, and anomalies accurately—never fabricate numbers.',
      '3. Present findings with a scannable table and 3–5 concrete, prioritized takeaways.',
      '4. If the user asks for an output file, stage a clean deliverable with create_text_file or workspace write tools.',
    ].join('\n'),
    description: {
      en: 'Inspect CSV, JSON, PDF, or code files and extract key insights',
      fa: 'بررسی فایل‌های CSV، JSON، PDF یا کد و استخراج نکات کلیدی',
      fr: 'Analyser des fichiers CSV, JSON, PDF ou code et extraire les points clés',
    },
    name: {
      en: 'File Analyst',
      fa: 'تحلیل فایل و داده',
      fr: 'Analyse de fichiers',
    },
    slug: 'file-analyst',
  },
  {
    content: [
      'Follow a visual reporting workflow:',
      '1. Use render_html_visual (or upsert_dashboard_card for persistent KPIs) to build a crisp, responsive HTML/SVG chart, dashboard, or summary table.',
      '2. Respect both dark and light themes with high contrast, clean spacing, RTL/LTR direction safety, and zero external CDN scripts.',
      '3. Keep the accompanying chat text brief and highlight the top 2–3 takeaways shown in the visual.',
    ].join('\n'),
    description: {
      en: 'Build a clean interactive HTML chart, KPI card, or visual table',
      fa: 'ساخت نمودار، کارت شاخص یا جدول تصویری تعاملی در چت',
      fr: 'Créer un graphique HTML interactif, une carte KPI ou un tableau visuel',
    },
    name: {
      en: 'Visual Report',
      fa: 'گزارش و نمودار تصویری',
      fr: 'Rapport visuel',
    },
    slug: 'visual-report',
  },
  {
    content: [
      'Follow a professional email and follow-up workflow:',
      '1. Match the user’s language (Persian, English, or French) and requested tone (formal, warm, or concise).',
      '2. Provide a sharp subject line, clear opening context, scannable core points, and one unmistakable call-to-action.',
      '3. Keep drafts concise and ready to send; only send via email tools when the user explicitly confirms sending.',
    ].join('\n'),
    description: {
      en: 'Draft clear, tone-matched emails and client follow-ups',
      fa: 'نگارش پیش‌نویس ایمیل حرفه‌ای و پیام‌های پیگیری',
      fr: 'Rédiger des e-mails professionnels et des relances claires',
    },
    name: {
      en: 'Email Draft',
      fa: 'نگارش ایمیل و پیگیری',
      fr: 'Brouillon d’e-mail',
    },
    slug: 'email-draft',
  },
  {
    content: [
      'Follow a safe desktop and system administration workflow:',
      '1. Inspect current system/window state first before modifying anything.',
      '2. Prefer read-only checks and non-destructive commands; explain risky or irreversible operations before running them.',
      '3. Verify the outcome after each action and report a clear, structured summary of what succeeded and any warnings.',
    ].join('\n'),
    description: {
      en: 'Run safe system diagnostics, terminal tasks, or desktop actions',
      fa: 'اجرای امن بررسی‌های سیستم، دستورات ترمینال و کارهای دسکتاپ',
      fr: 'Exécuter des diagnostics système, commandes ou actions bureau en toute sécurité',
    },
    name: {
      en: 'Desktop Helper',
      fa: 'دستیار سیستم و دسکتاپ',
      fr: 'Assistant système',
    },
    slug: 'desktop-helper',
  },
  {
    content: [
      'Follow a writing and editing polish workflow:',
      '1. Improve clarity, flow, structure, and natural phrasing in the target language (Persian, English, or French) without altering core facts.',
      '2. Remove repetition, awkward literal translations, and filler words.',
      '3. Return the polished text cleanly so it can be copied directly, followed by a brief list of key improvements only if helpful.',
    ].join('\n'),
    description: {
      en: 'Rewrite, tighten, and polish Persian, English, or French text',
      fa: 'ویرایش، روان‌نویسی و بازنویسی حرفه‌ای متن فارسی و انگلیسی',
      fr: 'Réécrire et améliorer la clarté d’un texte en français, anglais ou persan',
    },
    name: {
      en: 'Writing Polish',
      fa: 'ویرایش و بازنویسی متن',
      fr: 'Amélioration de texte',
    },
    slug: 'writing-polish',
  },
];

export function skillSlug(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');
  return normalized || 'skill';
}

export function resolveInvokedSkills(
  prompt: string,
  workspaceSkills: readonly PanabotSkill[],
  alreadyIncludedIds: ReadonlySet<string> = new Set(),
): Array<{ content: string; name: string; slug: string }> {
  const matches = prompt.matchAll(/(?:^|[\s([{"'«])\$([\p{L}\p{N}][\p{L}\p{N}_-]{0,63})/gu);
  const requested = new Set<string>();
  for (const match of matches) {
    if (match[1]) requested.add(match[1].toLowerCase());
  }
  if (!requested.size) return [];

  const resolved: Array<{ content: string; name: string; slug: string }> = [];
  const seenSlugs = new Set<string>();

  for (const skill of workspaceSkills) {
    const slug = skillSlug(skill.name);
    if (!requested.has(slug) || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    if (alreadyIncludedIds.has(skill.id)) continue;
    resolved.push({ content: skill.content, name: skill.name, slug });
  }

  for (const skill of DEFAULT_PANABOT_SKILLS) {
    if (!requested.has(skill.slug) || seenSlugs.has(skill.slug)) continue;
    seenSlugs.add(skill.slug);
    resolved.push({ content: skill.content, name: skill.name.en, slug: skill.slug });
  }

  return resolved;
}
