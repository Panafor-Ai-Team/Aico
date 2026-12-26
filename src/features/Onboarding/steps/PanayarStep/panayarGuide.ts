import { lambdaClient } from '@/libs/trpc/client';

import type {
  PanayarDiscoveryAnswer,
  PanayarGuideError,
  PanayarGuideResult,
  VerifiedWorkspaceModel,
} from './types';
import { pickPrimaryWorkspaceModel } from './workspaceModels';

/** Conversational onboarding asks 3 focused follow-up questions before generating the prompt. */
export const PANAYAR_FOLLOWUP_COUNT = 3;

export const PANAYAR_GUIDE_TIMEOUT_MS = 20_000;

export interface RequestPanayarGuidanceParams {
  answers: readonly PanayarDiscoveryAnswer[];
  interests: readonly string[];
  locale: string;
  preferredModel?: string;
  preferredProvider?: string;
  signal?: AbortSignal;
  userSentence?: string;
  verifiedModels: readonly VerifiedWorkspaceModel[];
}

interface RawGuideJson {
  tailoredPrompt?: string;
  workExample?: string;
}

const isPersian = (locale: string) =>
  locale === 'fa-IR' || locale === 'fa' || locale.startsWith('fa-');

const isFrench = (locale: string) =>
  locale === 'fr-FR' || locale === 'fr' || locale.startsWith('fr-');

export const extractJsonObject = (rawText: string): RawGuideJson | null => {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as RawGuideJson) : null;
  } catch {
    return null;
  }
};

export const classifyPanayarError = (error: unknown, errorContent?: unknown): PanayarGuideError => {
  const status =
    (typeof errorContent === 'object' && errorContent !== null && 'status' in errorContent
      ? Number((errorContent as { status?: unknown }).status)
      : undefined) ??
    (typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined);

  const message =
    (error instanceof Error ? error.message : String(error ?? '')) +
    ' ' +
    (typeof errorContent === 'object' && errorContent !== null && 'errorType' in errorContent
      ? String((errorContent as { errorType?: unknown }).errorType ?? '')
      : '');

  if (
    status === 401 ||
    status === 403 ||
    /unauthorized|forbidden|invalidaccesscode|noauth|401|403/i.test(message)
  ) {
    return { category: 'unauthorized', retryable: false };
  }

  if (/timeout|timed out|abort/i.test(message)) {
    return { category: 'timeout', retryable: true };
  }

  if (/network|failed to fetch|offline/i.test(message)) {
    return { category: 'network', retryable: true };
  }

  return { category: 'server', retryable: true };
};

/**
 * Deterministic localized fallback prompt builder.
 * Auto-weaves the user's own sentence when present so there are no empty
 * placeholders left to replace, and intentionally omits model recommendations.
 */
export const buildDeterministicPanayarResult = (params: {
  answers: readonly PanayarDiscoveryAnswer[];
  locale: string;
  userSentence?: string;
}): PanayarGuideResult => {
  const a1 = params.answers[0]?.answer.trim() || '';
  const a2 = params.answers[1]?.answer.trim() || '';
  const a3 = params.answers[2]?.answer.trim() || '';
  const topic = params.userSentence?.trim() || '';

  if (isPersian(params.locale)) {
    const role = a1 || 'کار روزانهٔ من';
    const task = a2 || 'مهم‌ترین کار امروز من';
    const tone = a3 || 'کوتاه، تیتروار و اجرایی';
    const target = topic ? `«${topic}»` : '[موضوع یا محصول واقعی من]';

    return {
      tailoredPrompt:
        `به عنوان یک همکار حرفه‌ای برای «${role}»، کمکم کن کار «${task}» را سریع و دقیق انجام دهم.\n` +
        `برای ${target} ۳ پیشنهاد مشخص و قابل اجرا بنویس:\n` +
        `۱) یک عنوان یا شروع شفاف\n` +
        `۲) متن آمادهٔ استفاده با قالب «${tone}»\n` +
        `۳) یک نکتهٔ عملی برای بهتر شدن نتیجه\n` +
        'از کلی‌گویی پرهیز کن و مستقیم سر اصل مطلب برو.',
      workExample: `برای «${task}» با لحن «${tone}»، ظرف چند ثانیه یک ساختار منظم با ۳ گزینهٔ آمادهٔ استفاده تحویل می‌گیرید.`,
    };
  }

  if (isFrench(params.locale)) {
    const role = a1 || 'mon travail quotidien';
    const task = a2 || 'ma tâche prioritaire du jour';
    const tone = a3 || 'concis et directement actionnable';
    const target = topic ? `« ${topic} »` : '[mon sujet ou produit réel]';

    return {
      tailoredPrompt:
        `Agis comme un partenaire précis pour « ${role} ». Aide-moi à réaliser « ${task} » rapidement et clairement.\n` +
        `Pour ${target}, propose 3 options concrètes :\n` +
        `1) Un titre ou une accroche claire\n` +
        `2) Un texte prêt à l'emploi dans un style « ${tone} »\n` +
        `3) Un conseil pratique pour affiner le résultat\n` +
        'Évite les généralités et va droit au but.',
      workExample: `Pour « ${task} » dans un style « ${tone} », vous obtenez en quelques secondes 3 options structurées prêtes à utiliser.`,
    };
  }

  const role = a1 || 'my day-to-day role';
  const task = a2 || 'my top recurring task';
  const tone = a3 || 'short and actionable';
  const target = topic ? `"${topic}"` : '[my real topic/product]';

  return {
    tailoredPrompt:
      `Act as a focused partner for "${role}". Help me complete "${task}" quickly and clearly.\n` +
      `For ${target}, provide 3 concrete options:\n` +
      `1) A clear headline or opener\n` +
      `2) Ready-to-use draft in a "${tone}" style\n` +
      `3) One practical tip to sharpen the result\n` +
      'Skip generic filler and get straight to the point.',
    workExample: `For "${task}" in a "${tone}" style, you get 3 structured, ready-to-use options in seconds.`,
  };
};

export const requestPanayarGuidance = async (
  params: RequestPanayarGuidanceParams,
): Promise<PanayarGuideResult> => {
  const fallback = buildDeterministicPanayarResult({
    answers: params.answers,
    locale: params.locale,
    userSentence: params.userSentence,
  });

  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const runnerModel = pickPrimaryWorkspaceModel(
    params.verifiedModels,
    params.preferredModel,
    params.preferredProvider,
  );

  // Route through the dedicated server-side Panayar onboarding tRPC endpoint
  // (fixed system prompt, capped tokens, backed by the hidden Panayar wallet
  // so brand-new 0-credit users still get tailored live prompts).
  try {
    const serverResult = await Promise.race([
      lambdaClient.panayarOnboarding.generatePrompt.mutate({
        answers: [...params.answers],
        interests: [...params.interests],
        locale: params.locale,
        model: runnerModel?.id,
        userSentence: params.userSentence,
      }),
      new Promise<null>((resolve) => {
        const timer = window.setTimeout(() => resolve(null), PANAYAR_GUIDE_TIMEOUT_MS);
        params.signal?.addEventListener(
          'abort',
          () => {
            window.clearTimeout(timer);
            resolve(null);
          },
          { once: true },
        );
      }),
    ]);

    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (serverResult?.tailoredPrompt?.trim() && serverResult?.workExample?.trim()) {
      return {
        tailoredPrompt: serverResult.tailoredPrompt.trim(),
        workExample: serverResult.workExample.trim(),
      };
    }
  } catch (error) {
    if ((error as DOMException)?.name === 'AbortError' || params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
  }

  return fallback;
};
