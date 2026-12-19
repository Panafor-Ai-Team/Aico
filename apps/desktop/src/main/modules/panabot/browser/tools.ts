import { z } from 'zod';

import type { ComputerTool } from '../device/computer';

export interface BrowserTabInfo {
  active: boolean;
  id: string;
  title: string;
  url: string;
}

export interface BrowserDownloadInfo {
  completedAt: number;
  filename: string;
  path: string;
  size: number;
  url: string;
}

export interface BrowserAutomationHandle {
  /** Throws PANABOT_BROWSER_HUMAN_CONTROL while the human holds the browser (QA B02). */
  assertBotMayAct?: () => void;
  click: (ref: string) => Promise<{ ok: boolean; error?: string; x?: number; y?: number }>;
  closeTab: (tabId?: string) => Promise<BrowserTabInfo[]>;
  fill: (ref: string, value: string) => Promise<{ ok: boolean; error?: string }>;
  handoffToHuman: (reason: string) => { origin: string; reason: string; url: string };
  listDownloads: () => BrowserDownloadInfo[];
  listTabs: () => BrowserTabInfo[];
  navigate: (
    url: string,
    signal: AbortSignal,
  ) => Promise<{ failed: boolean; origin: string; title: string; url: string }>;
  openTab: (url: string, signal: AbortSignal) => Promise<BrowserTabInfo>;
  pressKey: (key: string) => Promise<{ ok: boolean }>;
  readPage: () => Promise<{ content: string; selectedText: string; title: string; url: string }>;
  screenshot: () => Promise<{ image: string; title: string; url: string }>;
  scroll: (direction: 'down' | 'left' | 'right' | 'up', amount: number) => Promise<{ ok: boolean }>;
  selectOption: (ref: string, value: string) => Promise<{ ok: boolean; error?: string }>;
  snapshot: () => Promise<{ snapshot: string; title: string; url: string }>;
  switchTab: (tabId: string) => BrowserTabInfo;
  waitFor: (
    options: { ms?: number; text?: string },
    signal: AbortSignal,
  ) => Promise<{ found: boolean }>;
}

export const browserAutomationTools: ComputerTool[] = [
  {
    function: {
      description: 'Open or navigate the bot browser to an http(s) URL and wait for page load.',
      name: 'browser_navigate',
      parameters: {
        additionalProperties: false,
        properties: { url: { type: 'string' } },
        required: ['url'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Capture an interactive element snapshot of the current page with [ref=eN] handles (sensitive inputs like passwords and OTPs are automatically redacted). Call this before clicking or filling.',
      name: 'browser_snapshot',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Read the visible text content, title, and URL of the current browser page.',
      name: 'browser_read_page',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Click an interactive element using its ref id from browser_snapshot (e.g. "e3").',
      name: 'browser_click',
      parameters: {
        additionalProperties: false,
        properties: { ref: { type: 'string' } },
        required: ['ref'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Fill a text input, textarea, or contenteditable element by its snapshot ref.',
      name: 'browser_fill',
      parameters: {
        additionalProperties: false,
        properties: {
          ref: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['ref', 'value'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Select an option in a <select> combobox by its snapshot ref and option value or label.',
      name: 'browser_select',
      parameters: {
        additionalProperties: false,
        properties: {
          ref: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['ref', 'value'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Press a keyboard key in the active browser page (e.g. "Enter", "Tab", "Escape").',
      name: 'browser_press_key',
      parameters: {
        additionalProperties: false,
        properties: { key: { type: 'string' } },
        required: ['key'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Scroll the current browser page in a direction.',
      name: 'browser_scroll',
      parameters: {
        additionalProperties: false,
        properties: {
          amount: { maximum: 3000, minimum: 50, type: 'integer' },
          direction: { enum: ['down', 'left', 'right', 'up'], type: 'string' },
        },
        required: ['direction'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Wait until text appears on the current page or wait a bounded duration (ms).',
      name: 'browser_wait',
      parameters: {
        additionalProperties: false,
        properties: {
          ms: { maximum: 10_000, minimum: 100, type: 'integer' },
          text: { type: 'string' },
        },
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Capture a visual screenshot of the current browser page for inspection.',
      name: 'browser_screenshot',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Manage browser tabs: list, open a new tab, switch active tab, or close a tab.',
      name: 'browser_tabs',
      parameters: {
        additionalProperties: false,
        properties: {
          action: { enum: ['close', 'list', 'open', 'switch'], type: 'string' },
          tabId: { type: 'string' },
          url: { type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'List files recently downloaded in this bot browser session.',
      name: 'browser_downloads',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Hand browser control to the human user (e.g. to sign in, enter 2FA, or pass a human check) and pause the run until the user resumes.',
      name: 'browser_request_human_handoff',
      parameters: {
        additionalProperties: false,
        properties: {
          reason: { type: 'string' },
        },
        required: ['reason'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Fill a password or secret input directly from the user’s encrypted Integration Vault after explicit user consent. The secret value is never shown to the model.',
      name: 'browser_fill_vault_secret',
      parameters: {
        additionalProperties: false,
        properties: {
          credentialName: { type: 'string' },
          ref: { type: 'string' },
        },
        required: ['credentialName', 'ref'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const browserToolNames = new Set(browserAutomationTools.map((t) => t.function.name));

export function isBrowserAutomationTool(name: string): boolean {
  return browserToolNames.has(name);
}

const refPattern = /^e\d{1,4}$/u;

export interface BrowserToolExecutionResult {
  handoffQuestion?: string;
  image?: string;
  text: string;
}

export async function executeBrowserAutomationTool(
  name: string,
  rawArgs: string,
  handle: BrowserAutomationHandle,
  signal: AbortSignal,
  options?: {
    fillVaultSecret?: (credentialName: string, signal: AbortSignal) => Promise<string | undefined>;
  },
): Promise<BrowserToolExecutionResult> {
  signal.throwIfAborted();
  if (rawArgs.length > 20_000) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
  let raw: unknown;
  try {
    raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return { text: JSON.stringify({ status: 'invalid_arguments' }) };
  }

  // QA B02 follow-up: mutating browser actions (navigate/scroll/tabs too, not
  // just clicks/fills) refuse to run while the human holds the browser.
  const MUTATING_BROWSER_TOOLS = new Set([
    'browser_click',
    'browser_fill',
    'browser_navigate',
    'browser_press_key',
    'browser_scroll',
    'browser_select',
    'browser_tabs',
  ]);
  if (MUTATING_BROWSER_TOOLS.has(name)) handle.assertBotMayAct?.();

  switch (name) {
    case 'browser_navigate': {
      const parsed = z
        .object({ url: z.string().min(1).max(4096) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      const res = await handle.navigate(parsed.data.url, signal);
      // QA B07: a failed load keeps the previous page current — report it as
      // such instead of claiming `navigated` and letting the bot read the
      // stale page as if it were the requested one.
      return {
        text: JSON.stringify({ ...res, status: res.failed ? 'navigation_failed' : 'navigated' }),
      };
    }

    case 'browser_snapshot': {
      const res = await handle.snapshot();
      return { text: JSON.stringify(res) };
    }

    case 'browser_read_page': {
      const res = await handle.readPage();
      return { text: JSON.stringify(res) };
    }

    case 'browser_click': {
      const parsed = z
        .object({ ref: z.string().regex(refPattern) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return { text: JSON.stringify(await handle.click(parsed.data.ref)) };
    }

    case 'browser_fill': {
      const parsed = z
        .object({ ref: z.string().regex(refPattern), value: z.string().max(12_000) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return { text: JSON.stringify(await handle.fill(parsed.data.ref, parsed.data.value)) };
    }

    case 'browser_select': {
      const parsed = z
        .object({ ref: z.string().regex(refPattern), value: z.string().max(1000) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return {
        text: JSON.stringify(await handle.selectOption(parsed.data.ref, parsed.data.value)),
      };
    }

    case 'browser_press_key': {
      const parsed = z
        .object({ key: z.string().min(1).max(64) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return { text: JSON.stringify(await handle.pressKey(parsed.data.key)) };
    }

    case 'browser_scroll': {
      const parsed = z
        .object({
          amount: z.number().int().min(50).max(3000).optional(),
          direction: z.enum(['down', 'left', 'right', 'up']),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return {
        text: JSON.stringify(await handle.scroll(parsed.data.direction, parsed.data.amount ?? 500)),
      };
    }

    case 'browser_wait': {
      const parsed = z
        .object({
          ms: z.number().int().min(100).max(10_000).optional(),
          text: z.string().min(1).max(400).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return { text: JSON.stringify(await handle.waitFor(parsed.data, signal)) };
    }

    case 'browser_screenshot': {
      const shot = await handle.screenshot();
      return {
        image: shot.image,
        text: JSON.stringify({ status: 'captured', title: shot.title, url: shot.url }),
      };
    }

    case 'browser_tabs': {
      const parsed = z
        .object({
          action: z.enum(['close', 'list', 'open', 'switch']),
          tabId: z.string().max(100).optional(),
          url: z.string().max(4096).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (parsed.data.action === 'list')
        return { text: JSON.stringify({ tabs: handle.listTabs() }) };
      if (parsed.data.action === 'open') {
        if (!parsed.data.url) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
        const tab = await handle.openTab(parsed.data.url, signal);
        return { text: JSON.stringify({ status: 'opened', tab, tabs: handle.listTabs() }) };
      }
      if (parsed.data.action === 'switch') {
        if (!parsed.data.tabId) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
        const tab = handle.switchTab(parsed.data.tabId);
        return { text: JSON.stringify({ status: 'switched', tab }) };
      }
      const tabs = await handle.closeTab(parsed.data.tabId);
      return { text: JSON.stringify({ status: 'closed', tabs }) };
    }

    case 'browser_downloads': {
      return { text: JSON.stringify({ downloads: handle.listDownloads() }) };
    }

    case 'browser_request_human_handoff': {
      const parsed = z
        .object({ reason: z.string().trim().min(1).max(1000) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      const handed = handle.handoffToHuman(parsed.data.reason);
      return {
        handoffQuestion: `${handed.reason}\n(${handed.url || handed.origin})`,
        text: JSON.stringify({ ...handed, status: 'handed_to_human' }),
      };
    }

    case 'browser_fill_vault_secret': {
      const parsed = z
        .object({
          credentialName: z.string().trim().min(1).max(200),
          ref: z.string().regex(refPattern),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (!options?.fillVaultSecret) {
        return { text: JSON.stringify({ status: 'unavailable' }) };
      }
      const secret = await options.fillVaultSecret(parsed.data.credentialName, signal);
      if (!secret) return { text: JSON.stringify({ status: 'declined' }) };
      const res = await handle.fill(parsed.data.ref, secret);
      return { text: JSON.stringify({ ...res, credentialName: parsed.data.credentialName }) };
    }

    default: {
      return { text: JSON.stringify({ status: 'unknown_tool' }) };
    }
  }
}

/**
 * Discover open tabs on a local Chrome instance started with
 * `--remote-debugging-port` (strictly loopback 127.0.0.1).
 */
export async function listLocalChromeTabs(
  port = 9222,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Array<{ id: string; title: string; url: string; wsUrl?: string }>> {
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new Error('PANABOT_INVALID_INPUT');
  }
  const response = await fetcher(`http://127.0.0.1:${port}/json/list`, {
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(3000)])
      : AbortSignal.timeout(3000),
  });
  if (!response.ok) return [];
  const raw = (await response.json()) as unknown;
  const schema = z.array(
    z.object({
      id: z.string(),
      title: z.string().default(''),
      type: z.string().optional(),
      url: z.string().default(''),
      webSocketDebuggerUrl: z.string().optional(),
    }),
  );
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return [];
  return parsed.data
    .filter((entry) => entry.type === 'page' && /^https?:\/\//u.test(entry.url))
    .map((entry) => ({
      id: entry.id,
      title: entry.title,
      url: entry.url,
      ...(entry.webSocketDebuggerUrl && { wsUrl: entry.webSocketDebuggerUrl }),
    }));
}
