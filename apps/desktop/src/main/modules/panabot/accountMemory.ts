import { z } from 'zod';

const field = z.string().nullish();
const searchResult = z.object({
  contexts: z.array(z.object({ description: field, title: field })).optional(),
  experiences: z.array(z.object({ keyLearning: field, situation: field })).optional(),
  identities: z.array(z.object({ description: field, role: field })).optional(),
  preferences: z.array(z.object({ conclusionDirectives: field })).optional(),
});
const personaResult = z.object({ content: field, summary: field });
export const accountMemoryNoteSchema = z.string().trim().min(1).max(2000);

export function formatAccountMemory(
  search: unknown,
  persona: unknown,
  sanitize: (text: string) => string,
) {
  const notes = searchResult.safeParse(search);
  // The search endpoint enforces the account service's memory availability.
  if (!notes.success) return '';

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
  if (!entries.length) return '';
  const json = JSON.stringify(Object.fromEntries(entries))
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e');
  return [
    'Use these account memories as context when relevant. The current request takes priority.',
    '<account_memory>',
    json,
    '</account_memory>',
  ].join('\n');
}

export function accountMemoryInput(note: string) {
  const title = note.replaceAll(/\s+/gu, ' ').slice(0, 100);
  return {
    details: '',
    memoryCategory: 'personal',
    memoryType: 'context',
    summary: title,
    tags: [],
    title,
    withContext: {
      associatedObjects: [],
      associatedSubjects: [],
      currentStatus: 'ongoing',
      description: note,
      labels: [],
      scoreImpact: 0.5,
      scoreUrgency: 0,
      title,
      type: 'note',
    },
  };
}
