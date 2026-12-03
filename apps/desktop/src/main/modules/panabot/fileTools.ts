import { z } from 'zod';

import { type PanabotFiles, validOutputName } from './files';

export const createFileTool = {
  function: {
    name: 'create_text_file',
    description:
      'Create a named UTF-8 file in the agent workspace when the user requests a file. The user can open or export it from Files after the run completes. Supported extensions: txt, md, csv, tsv, json, log. Use a filename without a directory.',
    parameters: {
      additionalProperties: false,
      properties: { name: { type: 'string' }, content: { type: 'string' } },
      required: ['name', 'content'],
      type: 'object',
    },
  },
  type: 'function',
};

export function requestedFile(args: string) {
  if (args.length > 128_000) throw new Error('PANABOT_TOOL_INPUT');
  const parsed = z
    .object({
      name: z.string().refine(validOutputName),
      content: z
        .string()
        .max(64_000)
        .refine((value) => !value.includes('\0')),
    })
    .strict()
    .safeParse(JSON.parse(args));
  if (!parsed.success) throw new Error('PANABOT_TOOL_INPUT');
  return parsed.data;
}

export const browserSelectionTool = {
  function: {
    description:
      'Read the ordinary text the user selected in this bot’s browser and handed over for the mission.',
    name: 'read_selected_browser_text',
    parameters: { additionalProperties: false, properties: {}, type: 'object' },
  },
  type: 'function',
};

export const askUserTool = {
  function: {
    name: 'ask_user',
    description:
      'Pause this mission to ask the user one question when their input is necessary. Call alone.',
    parameters: {
      additionalProperties: false,
      properties: { question: { type: 'string' } },
      required: ['question'],
      type: 'object',
    },
  },
  type: 'function',
};

export function userQuestion(args: string) {
  if (args.length > 6000) throw new Error('PANABOT_TOOL_INPUT');
  let data: unknown;
  try {
    data = JSON.parse(args);
  } catch {
    throw new Error('PANABOT_TOOL_INPUT');
  }
  const result = z
    .object({ question: z.string().trim().min(1).max(4000) })
    .strict()
    .safeParse(data);
  if (!result.success) throw new Error('PANABOT_TOOL_INPUT');
  return result.data.question;
}

const ids = z.string().uuid();
const search = z.object({ file: ids, text: z.string().trim().min(1).max(200) }).strict();
const lines = z
  .object({
    count: z.number().int().min(1).max(20),
    file: ids,
    from: z.number().int().min(1).max(2_097_152),
  })
  .strict();

export function fileTools(selected: string[]) {
  if (!selected.length) return [];
  const file = { enum: selected, type: 'string' };
  return [
    {
      function: {
        name: 'search_selected_text',
        description: 'Find lines containing literal text in a file attached to this mission.',
        parameters: {
          additionalProperties: false,
          properties: { file, text: { type: 'string' } },
          required: ['file', 'text'],
          type: 'object',
        },
      },
      type: 'function',
    },
    {
      function: {
        name: 'read_selected_lines',
        description: 'Read a bounded range of lines from a file attached to this mission.',
        parameters: {
          additionalProperties: false,
          properties: {
            count: { maximum: 20, minimum: 1, type: 'integer' },
            file,
            from: { minimum: 1, type: 'integer' },
          },
          required: ['file', 'from', 'count'],
          type: 'object',
        },
      },
      type: 'function',
    },
  ];
}

export async function executeFileTool(
  files: PanabotFiles,
  selected: readonly string[],
  name: string,
  args: string,
): Promise<string> {
  if (args.length > 2000) throw new Error('PANABOT_TOOL_INPUT');
  let input: unknown;
  try {
    input = JSON.parse(args);
  } catch {
    throw new Error('PANABOT_TOOL_INPUT');
  }
  const checked =
    name === 'search_selected_text'
      ? search.safeParse(input)
      : name === 'read_selected_lines'
        ? lines.safeParse(input)
        : undefined;
  if (!checked?.success || !selected.includes(checked.data.file))
    throw new Error('PANABOT_TOOL_INPUT');
  const text = await files.content(checked.data.file);
  const data = checked.data;
  const output: { line: number; text: string }[] = [];
  const rows = text.split(/\r\n|\r|\n/);
  if ('text' in data) {
    const term = data.text.toLocaleLowerCase();
    for (const [index, line] of rows.entries()) {
      if (line.toLocaleLowerCase().includes(term))
        output.push({ line: index + 1, text: line.slice(0, 480) });
      if (output.length === 12) break;
    }
  } else {
    for (
      let index = data.from - 1;
      index < Math.min(rows.length, data.from - 1 + data.count);
      index++
    ) {
      output.push({ line: index + 1, text: rows[index].slice(0, 480) });
    }
  }
  return JSON.stringify(output);
}
