import { mkdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  editLocalFile,
  expandTilde,
  globLocalFiles,
  grepContent,
  listLocalFiles,
  moveLocalFiles,
  readLocalFile,
  resolveAgainstCwd,
  writeLocalFile,
} from '@lobechat/local-file-shell/file';
import { z } from 'zod';

import type { ComputerTool } from './computer';
import { isPathInside, resolveRealAncestor, type SystemPermissionGate } from './permissions';

const MAX_OUTPUT_CHARS = 24_000;
const MAX_WRITE_BYTES = 1_000_000;

export const filesystemTools: ComputerTool[] = [
  {
    function: {
      description:
        'List files and folders inside any local directory (supports ~, relative paths inside the agent workspace, or absolute paths). Use this instead of GUI clicks to inspect folders like Downloads, Documents, Desktop, or projects.',
      name: 'fs_list_dir',
      parameters: {
        additionalProperties: false,
        properties: {
          limit: { maximum: 200, minimum: 1, type: 'integer' },
          path: {
            description: 'Directory path (defaults to the agent workspace). Supports ~.',
            type: 'string',
          },
          sortBy: { enum: ['modifiedTime', 'name', 'size'], type: 'string' },
        },
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Read a local file with optional 1-based line range. Supports ~ and relative paths inside the agent workspace.',
      name: 'fs_read_file',
      parameters: {
        additionalProperties: false,
        properties: {
          endLine: { minimum: 1, type: 'integer' },
          path: { type: 'string' },
          startLine: { minimum: 1, type: 'integer' },
        },
        required: ['path'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Create or write a UTF-8 file on disk. Writing inside the agent workspace is allowed directly in session mode; writing outside requires user approval unless Full Control is enabled.',
      name: 'fs_write_file',
      parameters: {
        additionalProperties: false,
        properties: {
          content: { type: 'string' },
          overwrite: {
            description: 'Set false to refuse overwriting an existing file (default true).',
            type: 'boolean',
          },
          path: { type: 'string' },
        },
        required: ['content', 'path'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Edit an existing local file by replacing an exact text block without rewriting the entire file.',
      name: 'fs_edit_file',
      parameters: {
        additionalProperties: false,
        properties: {
          newText: { type: 'string' },
          oldText: { type: 'string' },
          path: { type: 'string' },
          replaceAll: { type: 'boolean' },
        },
        required: ['newText', 'oldText', 'path'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Find files matching a glob pattern (e.g. "**/*.ts", "*.pdf") under a directory.',
      name: 'fs_glob',
      parameters: {
        additionalProperties: false,
        properties: {
          cwd: { type: 'string' },
          pattern: { type: 'string' },
        },
        required: ['pattern'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Search text or regex pattern across files in a directory.',
      name: 'fs_grep',
      parameters: {
        additionalProperties: false,
        properties: {
          cwd: { type: 'string' },
          filePattern: { type: 'string' },
          mode: { enum: ['content', 'count', 'files_with_matches'], type: 'string' },
          pattern: { type: 'string' },
        },
        required: ['pattern'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Move or rename a local file or folder.',
      name: 'fs_move_file',
      parameters: {
        additionalProperties: false,
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
        },
        required: ['from', 'to'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Delete a local file or directory. Always requires explicit user approval unless Full Control is enabled or path is inside the agent workspace.',
      name: 'fs_delete_file',
      parameters: {
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          recursive: { type: 'boolean' },
        },
        required: ['path'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const fsToolNames = new Set(filesystemTools.map((tool) => tool.function.name));

export function isFilesystemTool(name: string): boolean {
  return fsToolNames.has(name);
}

const listInput = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
    path: z.string().max(2048).optional(),
    sortBy: z.enum(['modifiedTime', 'name', 'size']).optional(),
  })
  .strict();

const readInput = z
  .object({
    endLine: z.number().int().min(1).optional(),
    path: z.string().min(1).max(2048),
    startLine: z.number().int().min(1).optional(),
  })
  .strict();

const writeInput = z
  .object({
    content: z.string().max(MAX_WRITE_BYTES),
    overwrite: z.boolean().optional(),
    path: z.string().min(1).max(2048),
  })
  .strict();

const editInput = z
  .object({
    newText: z.string().max(MAX_WRITE_BYTES),
    oldText: z.string().min(1).max(MAX_WRITE_BYTES),
    path: z.string().min(1).max(2048),
    replaceAll: z.boolean().optional(),
  })
  .strict();

const globInput = z
  .object({
    cwd: z.string().max(2048).optional(),
    pattern: z.string().min(1).max(512),
  })
  .strict();

const grepInput = z
  .object({
    cwd: z.string().max(2048).optional(),
    filePattern: z.string().max(256).optional(),
    mode: z.enum(['content', 'count', 'files_with_matches']).optional(),
    pattern: z.string().min(1).max(512),
  })
  .strict();

const moveInput = z
  .object({
    from: z.string().min(1).max(2048),
    to: z.string().min(1).max(2048),
  })
  .strict();

const deleteInput = z
  .object({
    path: z.string().min(1).max(2048),
    recursive: z.boolean().optional(),
  })
  .strict();

function resolvePath(raw: string | undefined, workspaceRoot: string): string {
  if (!raw || !raw.trim()) return workspaceRoot;
  const expanded = expandTilde(raw.trim()) ?? raw.trim();
  return resolveAgainstCwd(expanded, workspaceRoot) ?? path.resolve(workspaceRoot, expanded);
}

function boundedJson(value: unknown): string {
  const text = JSON.stringify(value);
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return JSON.stringify({
    preview: text.slice(0, MAX_OUTPUT_CHARS - 64),
    truncated: true,
  });
}

export async function ensureBotWorkspace(scopeDir: string, botId: string): Promise<string> {
  const safeId = botId.replaceAll(/[^\w-]/gu, '');
  const dir = path.join(scopeDir, 'workspaces', safeId || 'default');
  await mkdir(dir, { mode: 0o700, recursive: true });
  return dir;
}

export async function executeFilesystemTool(
  name: string,
  rawArgs: string,
  workspaceRoot: string,
  gate: SystemPermissionGate,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  if (rawArgs.length > MAX_WRITE_BYTES + 4096) {
    return JSON.stringify({ error: 'Input payload too large', status: 'invalid_arguments' });
  }
  let parsedRaw: unknown;
  try {
    parsedRaw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return JSON.stringify({ error: 'Invalid JSON arguments', status: 'invalid_arguments' });
  }

  switch (name) {
    case 'fs_list_dir': {
      const parsed = listInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const target = resolvePath(parsed.data.path, workspaceRoot);
      const allowed = await gate.authorize(
        { detail: target, summary: `List directory: ${target}`, tier: 'safe_read', tool: name },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const result = await listLocalFiles({
        limit: parsed.data.limit ?? 100,
        path: target,
        sortBy: parsed.data.sortBy ?? 'name',
      });
      return boundedJson({
        entries: result.files.map((item) => ({
          isDirectory: item.isDirectory,
          modifiedTime: item.modifiedTime,
          name: item.name,
          path: item.path,
          size: item.size,
        })),
        path: target,
        totalCount: result.totalCount,
      });
    }

    case 'fs_read_file': {
      const parsed = readInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const target = resolvePath(parsed.data.path, workspaceRoot);
      const allowed = await gate.authorize(
        { detail: target, summary: `Read file: ${target}`, tier: 'safe_read', tool: name },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const loc: [number, number] | undefined =
        parsed.data.startLine !== undefined
          ? [parsed.data.startLine - 1, (parsed.data.endLine ?? parsed.data.startLine + 200) - 1]
          : undefined;
      const result = await readLocalFile({ cwd: workspaceRoot, loc, path: target });
      return boundedJson({
        content: result.content,
        fileType: result.fileType,
        filename: result.filename,
        lineCount: result.lineCount,
        loc: result.loc,
        path: target,
        totalLineCount: result.totalLineCount,
        truncated: Boolean(result.truncated),
      });
    }

    case 'fs_write_file': {
      const parsed = writeInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const target = resolvePath(parsed.data.path, workspaceRoot);
      const inside = isPathInside(target, workspaceRoot);
      const allowed = await gate.authorize(
        {
          detail: `${target} (${parsed.data.content.length} chars)`,
          summary: `Write file: ${target}`,
          tier: inside ? 'workspace_write' : 'sensitive_write',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      if (parsed.data.overwrite === false) {
        const exists = await stat(target)
          .then(() => true)
          .catch(() => false);
        if (exists) {
          return JSON.stringify({ error: 'File already exists', path: target, status: 'exists' });
        }
      }
      const res = await writeLocalFile({
        content: parsed.data.content,
        cwd: workspaceRoot,
        path: target,
      });
      return JSON.stringify(
        res.success
          ? {
              bytes: Buffer.byteLength(parsed.data.content, 'utf8'),
              path: target,
              status: 'written',
            }
          : { error: res.error, path: target, status: 'failed' },
      );
    }

    case 'fs_edit_file': {
      const parsed = editInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const target = resolvePath(parsed.data.path, workspaceRoot);
      const inside = isPathInside(target, workspaceRoot);
      const allowed = await gate.authorize(
        {
          detail: target,
          summary: `Edit file: ${target}`,
          tier: inside ? 'workspace_write' : 'sensitive_write',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const res = await editLocalFile({
        cwd: workspaceRoot,
        file_path: target,
        new_string: parsed.data.newText,
        old_string: parsed.data.oldText,
        replace_all: parsed.data.replaceAll,
      });
      return boundedJson({ ...res, path: target });
    }

    case 'fs_glob': {
      const parsed = globInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const base = resolvePath(parsed.data.cwd, workspaceRoot);
      const allowed = await gate.authorize(
        {
          detail: `${base} :: ${parsed.data.pattern}`,
          summary: `Glob files in ${base}`,
          tier: 'safe_read',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const res = await globLocalFiles({ cwd: base, pattern: parsed.data.pattern });
      return boundedJson({
        ...res,
        cwd: base,
        files: res.files.slice(0, 200),
      });
    }

    case 'fs_grep': {
      const parsed = grepInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const base = resolvePath(parsed.data.cwd, workspaceRoot);
      const allowed = await gate.authorize(
        {
          detail: `${base} :: ${parsed.data.pattern}`,
          summary: `Search content in ${base}`,
          tier: 'safe_read',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const res = await grepContent({
        cwd: base,
        filePattern: parsed.data.filePattern,
        output_mode: parsed.data.mode ?? 'files_with_matches',
        pattern: parsed.data.pattern,
      });
      return boundedJson({
        ...res,
        cwd: base,
        matches: res.matches.slice(0, 200),
      });
    }

    case 'fs_move_file': {
      const parsed = moveInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const from = resolvePath(parsed.data.from, workspaceRoot);
      const to = resolvePath(parsed.data.to, workspaceRoot);
      const inside = isPathInside(from, workspaceRoot) && isPathInside(to, workspaceRoot);
      const allowed = await gate.authorize(
        {
          detail: `${from} -> ${to}`,
          summary: `Move ${from} to ${to}`,
          tier: inside ? 'workspace_write' : 'sensitive_write',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const res = await moveLocalFiles({
        cwd: workspaceRoot,
        items: [{ newPath: to, oldPath: from }],
      });
      return boundedJson({ results: res });
    }

    case 'fs_delete_file': {
      const parsed = deleteInput.safeParse(parsedRaw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const target = resolvePath(parsed.data.path, workspaceRoot);
      const realTarget = resolveRealAncestor(target);
      const realHome = resolveRealAncestor(os.homedir());
      // Never allow deleting filesystem root or home directory itself.
      if (path.dirname(realTarget) === realTarget || realTarget === realHome) {
        return JSON.stringify({
          error: 'Refused to delete filesystem root or home directory',
          status: 'declined',
        });
      }
      const inside = isPathInside(target, workspaceRoot);
      const allowed = await gate.authorize(
        {
          detail: target,
          summary: `Delete ${target}`,
          tier: inside ? 'workspace_write' : 'sensitive_write',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      await rm(target, { force: false, recursive: Boolean(parsed.data.recursive) });
      return JSON.stringify({ path: target, status: 'deleted' });
    }

    default: {
      return JSON.stringify({ status: 'unknown_tool' });
    }
  }
}
