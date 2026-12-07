import { SKIP, visit } from 'unist-util-visit';

import { getSmartTextDirection } from '@/utils/textDirection';

const BLOCK_TAGS = new Set([
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ol',
  'p',
  'table',
  'ul',
]);

const CODE_TAGS = new Set(['code', 'pre']);
const IGNORED_PROSE_TAGS = new Set(['code', 'math', 'pre', 'script', 'style', 'svg']);

interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
  value?: unknown;
}

const getRawText = (node: HastNode): string => {
  if (node.type === 'text') return String(node.value ?? '');
  if (!Array.isArray(node.children)) return '';
  return node.children.map(getRawText).join('');
};

const extractProseText = (node: HastNode): string => {
  if (node.type === 'text') return String(node.value ?? '');
  if (node.type === 'element') {
    const tag = node.tagName ?? '';
    if (IGNORED_PROSE_TAGS.has(tag)) return ' ';
    if (tag === 'a') {
      const href = typeof node.properties?.href === 'string' ? node.properties.href.trim() : '';
      const text = getRawText(node).trim();
      if (href && (text === href || text === href.replace(/^https?:\/\//i, ''))) return ' ';
    }
  }
  if (!Array.isArray(node.children)) return '';
  return node.children
    .map(extractProseText)
    .join(node.type === 'element' && BLOCK_TAGS.has(node.tagName ?? '') ? ' ' : '');
};

const resolveListDirection = (node: HastNode): 'ltr' | 'rtl' | null => {
  if (!Array.isArray(node.children)) return null;
  let first: 'ltr' | 'rtl' | null = null;
  let rtlCount = 0;
  let ltrCount = 0;

  for (const child of node.children) {
    if (child.type !== 'element' || child.tagName !== 'li') continue;
    const dir = getSmartTextDirection(extractProseText(child));
    if (!dir) continue;
    if (!first) first = dir;
    if (dir === 'rtl') rtlCount++;
    else ltrCount++;
  }

  if (rtlCount === 0 && ltrCount === 0) return null;
  if (rtlCount > ltrCount) return 'rtl';
  if (ltrCount > rtlCount) return 'ltr';
  return first;
};

/**
 * Rehype plugin that sets smart per-block `dir="rtl" | "ltr"` attributes on
 * rendered Markdown blocks while keeping code elements strictly `dir="ltr"`.
 * Neutral-only blocks keep `dir` unset so they inherit the message/app fallback.
 */
export const rehypeSmartDirection = () => (tree: any) => {
  visit(tree, 'element', (node: HastNode) => {
    const tag = node.tagName ?? '';

    if (CODE_TAGS.has(tag)) {
      node.properties = {
        ...node.properties,
        dir: node.properties?.dir ?? 'ltr',
      };
      return SKIP;
    }

    if (!BLOCK_TAGS.has(tag) || node.properties?.dir) return;

    const dir =
      tag === 'ul' || tag === 'ol'
        ? resolveListDirection(node)
        : getSmartTextDirection(extractProseText(node));
    if (dir) {
      node.properties = {
        ...node.properties,
        dir,
      };
    }
  });
};
