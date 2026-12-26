import {
  DEFAULT_PROVIDER,
  getLocalizedBrandingInboxName,
  getLocalizedBrandingName,
  OPENROUTER_AUTO_MODEL_ID,
  toLiveManagedModelId,
} from '@lobechat/business-const';
import { RequestTrigger } from '@lobechat/types';
import { z } from 'zod';

import { authedProcedure, router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { initModelRuntimeFromDB } from '@/server/modules/ModelRuntime';
import { getPanayarWalletConfig } from '@/server/services/aico/panayarWallet';

const generatePromptInputSchema = z.object({
  answers: z
    .array(
      z.object({
        answer: z.string().max(400),
        question: z.string().max(300),
      }),
    )
    .max(3)
    .default([]),
  interests: z.array(z.string().max(120)).max(20).default([]),
  locale: z.string().max(24).default('fa-IR'),
  model: z.string().max(120).optional(),
  userSentence: z.string().max(500).optional(),
});

const isPersian = (locale: string) =>
  locale === 'fa-IR' || locale === 'fa' || locale.startsWith('fa-');

const isFrench = (locale: string) =>
  locale === 'fr-FR' || locale === 'fr' || locale.startsWith('fr-');

const buildServerSystemPrompt = (locale: string, hasUserSentence: boolean): string => {
  const brandName = getLocalizedBrandingName(locale);
  const guideName = getLocalizedBrandingInboxName(locale);

  const languageRule = isPersian(locale)
    ? 'Write all strings in natural, warm, polite Persian ("شما" register).'
    : isFrench(locale)
      ? 'Write all strings in natural, polite French ("vous" register).'
      : 'Write all strings in clear, natural English.';

  return [
    `You are ${guideName}, the in-app onboarding guide for ${brandName}.`,
    'Rules:',
    '- Version 1 ONLY guides and writes a ready-to-use starter prompt. Do NOT execute the task or suggest a specific AI model.',
    '- Never mention LobeHub, LobeChat, or internal identifiers.',
    `- ${languageRule}`,
    hasUserSentence
      ? '- The user already described their real context/goal. Weave it directly into tailoredPrompt so no empty [brackets] are needed.'
      : '- Keep at most one short [bracketed] placeholder for their real topic/product if needed.',
    '',
    'Return ONLY valid JSON with these exact keys:',
    '{"workExample":"<1-2 concise sentences showing the concrete result for their work>","tailoredPrompt":"<a clear, ready-to-run prompt>"}',
  ].join('\n');
};

const extractTextFromRuntimeResponse = async (response: Response): Promise<string> => {
  const raw = await response.text();
  if (!raw.trim()) return '';

  // Handle standard non-streaming JSON chat completion payloads first.
  if (raw.trim().startsWith('{')) {
    try {
      const json = JSON.parse(raw) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      if (typeof content === 'string') return content;
    } catch {
      // fall through to SSE parser
    }
  }

  // Handle LobeHub model-runtime SSE text events (`event: text\ndata: "..."`).
  const chunks: string[] = [];
  const lines = raw.split(/\r?\n/);
  let currentEvent = '';
  for (const line of lines) {
    if (line.startsWith('event:')) {
      currentEvent = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (currentEvent === 'text') {
        try {
          const decoded = JSON.parse(payload);
          if (typeof decoded === 'string') chunks.push(decoded);
        } catch {
          chunks.push(payload);
        }
      }
    }
  }

  return chunks.length > 0 ? chunks.join('') : raw;
};

const parsePromptJson = (
  rawText: string,
): { tailoredPrompt: string; workExample: string } | null => {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as {
      tailoredPrompt?: unknown;
      workExample?: unknown;
    };
    if (
      typeof parsed.tailoredPrompt === 'string' &&
      parsed.tailoredPrompt.trim() &&
      typeof parsed.workExample === 'string' &&
      parsed.workExample.trim()
    ) {
      return {
        tailoredPrompt: parsed.tailoredPrompt.trim(),
        workExample: parsed.workExample.trim(),
      };
    }
  } catch {
    return null;
  }
  return null;
};

const panayarOnboardingProcedure = authedProcedure.use(serverDatabase);

/**
 * Dedicated server-side Panayar onboarding prompt builder.
 *
 * Uses a fixed server-controlled system prompt and capped output tokens with
 * `panayarEligible: true` so brand-new 0-credit users can receive live tailored
 * onboarding prompts funded by the hidden Panayar wallet without exposing any
 * forgeable client chat bypass.
 */
export const panayarOnboardingRouter = router({
  generatePrompt: panayarOnboardingProcedure
    .input(generatePromptInputSchema)
    .mutation(async ({ ctx, input }) => {
      const cfg = getPanayarWalletConfig();
      const firstAllowedModel = cfg.allowedModels.size > 0 ? [...cfg.allowedModels][0] : undefined;
      const requestedModel = input.model?.trim() || firstAllowedModel || OPENROUTER_AUTO_MODEL_ID;
      const modelId = toLiveManagedModelId(requestedModel);

      const userParts: string[] = [];
      if (input.interests.length > 0) {
        userParts.push(`Selected interests: ${input.interests.join(', ')}`);
      }
      if (input.userSentence?.trim()) {
        userParts.push(`User's own words: ${input.userSentence.trim()}`);
      }
      if (input.answers.length > 0) {
        userParts.push(
          '3 follow-up answers:\n' +
            input.answers.map((a, i) => `Q${i + 1}: ${a.question}\nA${i + 1}: ${a.answer}`).join('\n'),
        );
      }

      try {
        const runtime = await initModelRuntimeFromDB(
          ctx.serverDB,
          ctx.userId,
          DEFAULT_PROVIDER,
          ctx.workspaceId ?? undefined,
          {
            billingContext: { source: 'personal' },
            modelId,
            panayarEligible: true,
          },
        );

        const response = await runtime.chat(
          {
            max_tokens: 600,
            messages: [
              {
                content: buildServerSystemPrompt(input.locale, Boolean(input.userSentence?.trim())),
                role: 'system',
              },
              {
                content: userParts.join('\n\n') || 'Build a practical starter prompt for daily work.',
                role: 'user',
              },
            ],
            model: modelId,
            stream: false,
          },
          {
            metadata: { trigger: RequestTrigger.Onboarding },
            user: ctx.userId,
          },
        );

        if (!response.ok) return null;
        const text = await extractTextFromRuntimeResponse(response);
        return parsePromptJson(text);
      } catch {
        // Non-blocking: client gracefully falls back to its deterministic localized builder.
        return null;
      }
    }),
});

export type PanayarOnboardingRouter = typeof panayarOnboardingRouter;
