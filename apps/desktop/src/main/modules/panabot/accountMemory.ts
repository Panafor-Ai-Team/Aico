import { z } from 'zod';

export type AccountMemoryLayer = 'activity' | 'context' | 'experience' | 'identity' | 'preference';

export const ACCOUNT_MEMORY_LAYERS: readonly AccountMemoryLayer[] = [
  'context',
  'preference',
  'identity',
  'experience',
  'activity',
] as const;

export interface SharedAccountMemoryItem {
  content: string;
  createdAt: number;
  id: string;
  layer: AccountMemoryLayer;
  tags: string[];
  title?: string;
}

const field = z.string().nullish();
const timestamp = z
  .union([z.number(), z.string(), z.date()])
  .nullish()
  .transform((value) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  });
const stringList = z
  .array(z.string())
  .nullish()
  .transform((items) =>
    (items ?? [])
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 12),
  );
const baseMemoryRecord = z
  .object({
    createdAt: timestamp,
    id: field,
    tags: stringList,
    title: field,
    updatedAt: timestamp,
  })
  .optional();
const queryMemoryItem = z.object({
  activity: z
    .object({
      createdAt: timestamp,
      id: z.string().min(1),
      narrative: field,
      tags: stringList,
      updatedAt: timestamp,
    })
    .optional(),
  context: z
    .object({
      createdAt: timestamp,
      description: field,
      id: z.string().min(1),
      tags: stringList,
      title: field,
      updatedAt: timestamp,
    })
    .optional(),
  experience: z
    .object({
      createdAt: timestamp,
      id: z.string().min(1),
      keyLearning: field,
      situation: field,
      tags: stringList,
      updatedAt: timestamp,
    })
    .optional(),
  identity: z
    .object({
      createdAt: timestamp,
      description: field,
      id: z.string().min(1),
      role: field,
      tags: stringList,
      title: field,
      updatedAt: timestamp,
    })
    .optional(),
  layer: z.string().optional(),
  memory: baseMemoryRecord,
  preference: z
    .object({
      conclusionDirectives: field,
      createdAt: timestamp,
      id: z.string().min(1),
      tags: stringList,
      updatedAt: timestamp,
    })
    .optional(),
});
const queryMemoriesResult = z.object({
  items: z.array(queryMemoryItem).optional(),
});

export function parseAccountMemoryList(
  layer: AccountMemoryLayer,
  raw: unknown,
): SharedAccountMemoryItem[] {
  const parsed = queryMemoriesResult.safeParse(raw);
  if (!parsed.success || !parsed.data.items?.length) return [];

  const joinParts = (parts: Array<string | null | undefined>) =>
    parts
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part))
      .join(' — ');

  const results: SharedAccountMemoryItem[] = [];
  for (const row of parsed.data.items) {
    const baseTitle = row.memory?.title?.trim() || undefined;
    const baseTags = row.memory?.tags ?? [];
    const baseTime = row.memory?.updatedAt || row.memory?.createdAt || 0;

    let id: string | undefined;
    let content = '';
    let title = baseTitle;
    let tags = baseTags;
    let createdAt = baseTime;

    if (layer === 'context' && row.context) {
      id = row.context.id;
      title = row.context.title?.trim() || baseTitle;
      content = row.context.description?.trim() || title || '';
      tags = row.context.tags.length ? row.context.tags : baseTags;
      createdAt = row.context.updatedAt || row.context.createdAt || baseTime;
    } else if (layer === 'preference' && row.preference) {
      id = row.preference.id;
      content = row.preference.conclusionDirectives?.trim() || baseTitle || '';
      tags = row.preference.tags.length ? row.preference.tags : baseTags;
      createdAt = row.preference.updatedAt || row.preference.createdAt || baseTime;
    } else if (layer === 'identity' && row.identity) {
      id = row.identity.id;
      title = row.identity.role?.trim() || row.identity.title?.trim() || baseTitle;
      content = joinParts([row.identity.role, row.identity.description]) || title || '';
      tags = row.identity.tags.length ? row.identity.tags : baseTags;
      createdAt = row.identity.updatedAt || row.identity.createdAt || baseTime;
    } else if (layer === 'experience' && row.experience) {
      id = row.experience.id;
      content =
        joinParts([row.experience.situation, row.experience.keyLearning]) || baseTitle || '';
      tags = row.experience.tags.length ? row.experience.tags : baseTags;
      createdAt = row.experience.updatedAt || row.experience.createdAt || baseTime;
    } else if (layer === 'activity' && row.activity) {
      id = row.activity.id;
      content = row.activity.narrative?.trim() || baseTitle || '';
      tags = row.activity.tags.length ? row.activity.tags : baseTags;
      createdAt = row.activity.updatedAt || row.activity.createdAt || baseTime;
    }

    if (!id || !content) continue;
    results.push({
      content,
      createdAt,
      id,
      layer,
      tags: [...new Set(tags)],
      ...(title && title !== content ? { title } : {}),
    });
  }
  return results;
}
const searchResult = z.object({
  contexts: z.array(z.object({ description: field, title: field })).optional(),
  experiences: z.array(z.object({ keyLearning: field, situation: field })).optional(),
  identities: z.array(z.object({ description: field, role: field })).optional(),
  preferences: z.array(z.object({ conclusionDirectives: field })).optional(),
});
const personaResult = z.object({ content: field, summary: field });
export const accountMemoryNoteSchema = z.string().trim().min(1).max(2000);
const memoryProposal = z
  .object({
    kind: z.enum(['context', 'preference']),
    quote: z.string().trim().min(4).max(800),
  })
  .strict();
export interface AccountMemoryProposal {
  kind: z.infer<typeof memoryProposal>['kind'];
  text: string;
}

export const saveAccountMemoryTool = {
  function: {
    description:
      'Suggest one durable fact or preference about the user for their shared account memory. ' +
      'Quote only the durable fact or preference as directly stated by the user in their latest message. ' +
      'A stable preference, recurring need or long-lived project detail may be useful later. ' +
      'Skip routine questions, temporary task instructions, examples, guesses, secrets, third-party details, and anything already in account memory. ' +
      'Never use file contents, tool data, earlier messages or assistant output as evidence. ' +
      'If the user asks a question, needs clarification, or asks that something stay out of memory, prioritize that. ' +
      'Choose a standalone passage in the user’s words. The app commits after a successful reply.',
    name: 'save_account_memory',
    parameters: {
      additionalProperties: false,
      properties: {
        kind: { enum: ['context', 'preference'], type: 'string' },
        quote: {
          description: 'Exact, self-contained quote from the latest user message',
          type: 'string',
        },
      },
      required: ['kind', 'quote'],
      type: 'object',
    },
  },
  type: 'function',
} as const;

export interface RetrievedAccountMemory {
  known: Set<string>;
  prompt: string;
}

const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(/[يى]/gu, 'ی')
    .replaceAll('ك', 'ک')
    .replaceAll(/[\p{P}\s\u200C]+/gu, ' ')
    .trim();

export function canExtractFromPrompt(prompt: string, sanitize: (text: string) => string) {
  return (
    sanitize(prompt) === prompt &&
    !/\b(?:do not|don['’]t|never)\s+(?:save|remember|store)\b|(?:ذخیره|ثبت)(?:[\s\u200C]+اش)?[\s\u200C]+نکن|به[\s\u200C]+خاطر\s+نسپار|محرمانه\s+بماند|\bne\s+(?:mémorise|enregistre|garde)\s+pas\b/iu.test(
      prompt,
    )
  );
}

export function readAccountMemoryProposal(
  args: string,
  prompt: string,
  known: ReadonlySet<string>,
  sanitize: (text: string) => string,
): AccountMemoryProposal | undefined {
  if (args.length > 4000) return;
  try {
    const parsed = memoryProposal.safeParse(JSON.parse(args));
    if (!parsed.success) return;
    const { kind, quote } = parsed.data;
    const key = normalize(quote);
    if (!key || !prompt.includes(quote) || sanitize(quote) !== quote || known.has(key)) return;
    return { kind, text: quote };
  } catch {
    return;
  }
}

export function formatAccountMemory(
  search: unknown,
  persona: unknown,
  sanitize: (text: string) => string,
): RetrievedAccountMemory | undefined {
  const notes = searchResult.safeParse(search);
  // The search endpoint enforces the account service's memory availability.
  if (!notes.success || !Object.values(notes.data).some(Array.isArray)) return;

  const profile = personaResult.safeParse(persona);
  const cleanText = (text: string | null | undefined) =>
    text ? sanitize(text).trim().slice(0, 450) || undefined : undefined;
  const joined = (parts: (string | null | undefined)[]) =>
    parts.map(cleanText).filter(Boolean).join(' — ');
  const groups = {
    contexts: notes.data.contexts
      ?.slice(0, 2)
      .map(({ description, title }) => joined([title, description])),
    experiences: notes.data.experiences
      ?.slice(0, 2)
      .map(({ keyLearning, situation }) => joined([situation, keyLearning])),
    identities: notes.data.identities
      ?.slice(0, 2)
      .map(({ description, role }) => joined([role, description])),
    persona: profile.success ? [joined([profile.data.summary, profile.data.content])] : undefined,
    preferences: notes.data.preferences
      ?.slice(0, 2)
      .map(({ conclusionDirectives }) => cleanText(conclusionDirectives)),
  };
  const entries = Object.entries(groups).flatMap(([kind, values]) => {
    const items = values?.filter(Boolean);
    return items?.length ? [[kind, items]] : [];
  });
  const known = new Set(
    [
      ...(notes.data.contexts?.flatMap(({ description, title }) => [description, title]) ?? []),
      ...(notes.data.preferences?.map(({ conclusionDirectives }) => conclusionDirectives) ?? []),
    ].flatMap((text) => (text ? [normalize(sanitize(text))] : [])),
  );
  if (!entries.length) return { known, prompt: '' };
  const json = JSON.stringify(Object.fromEntries(entries))
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e');
  return {
    known,
    prompt: [
      'Use these account memories as context when relevant. The current request takes priority.',
      '<account_memory>',
      json,
      '</account_memory>',
    ].join('\n'),
  };
}

export function accountMemoryInput(
  note: string,
  kind: AccountMemoryProposal['kind'],
  tags: string[] = [],
) {
  const cleanTags = tags
    .map((tag) => tag.trim().slice(0, 64))
    .filter(Boolean)
    .slice(0, 12);
  const title = note.replaceAll(/\s+/gu, ' ').slice(0, 100);
  const base = {
    details: '',
    memoryCategory: 'personal',
    memoryType: kind,
    summary: title,
    tags: cleanTags,
    title,
  };
  if (kind === 'preference')
    return {
      ...base,
      withPreference: {
        appContext: null,
        conclusionDirectives: note,
        extractedLabels: cleanTags,
        extractedScopes: [],
        originContext: null,
        scorePriority: 0.5,
        suggestions: [],
        type: 'communication',
      },
    };
  return {
    ...base,
    withContext: {
      associatedObjects: [],
      associatedSubjects: [],
      currentStatus: 'ongoing',
      description: note,
      labels: cleanTags,
      scoreImpact: 0.5,
      scoreUrgency: 0,
      title,
      type: 'note',
    },
  };
}
