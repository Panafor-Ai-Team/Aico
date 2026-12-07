import { LexicalRenderer, type NodeRenderer } from '@lobehub/editor/renderer';
import { createStaticStyles, cx } from 'antd-style';
import type { SerializedEditorState } from 'lexical';
import {
  createElement,
  type CSSProperties,
  isValidElement,
  memo,
  type ReactNode,
  useMemo,
} from 'react';
import { useTranslation } from 'react-i18next';

import { ActionTagNode } from '@/features/ChatInput/InputEditor/ActionTag/ActionTagNode';
import { LocalFileTagNode } from '@/features/ChatInput/InputEditor/LocalFileTag';
import { mentionFilledClassName } from '@/features/ChatInput/InputEditor/mentionStyle';
import { ReferTopicNode } from '@/features/ChatInput/InputEditor/ReferTopic/ReferTopicNode';
import { getSmartTextDirection, resolveAppDirection } from '@/utils/textDirection';

interface RichTextMessageProps {
  editorState: unknown;
}

const LINE_HEIGHT = 1.6;
const INLINE_CODE_FORMAT = 16;
const IGNORED_NODE_TYPES = new Set(['code', 'code-highlight', 'codeblock', 'math', 'mermaid']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const styles = createStaticStyles(({ css }) => ({
  root: css`
    p,
    h1,
    h2,
    h3,
    h4,
    h5,
    h6,
    li,
    blockquote {
      text-align: start;
    }

    code,
    pre {
      direction: ltr;
      unicode-bidi: isolate;
    }

    ol:has(> li:first-child[dir='rtl']),
    ul:has(> li:first-child[dir='rtl']) {
      direction: rtl;
    }

    ol:has(> li:first-child[dir='ltr']),
    ul:has(> li:first-child[dir='ltr']) {
      direction: ltr;
    }
  `,
}));

const style: CSSProperties = {
  '--common-line-height': LINE_HEIGHT,
  'unicodeBidi': 'plaintext',
} as CSSProperties;
const EXTRA_NODES = [ActionTagNode, ReferTopicNode, LocalFileTagNode];

const extractRawLexicalText = (node: Record<string, any> | null | undefined): string => {
  if (!node || typeof node !== 'object') return '';
  if (typeof node.text === 'string') return node.text;
  if (!Array.isArray(node.children)) return '';
  return node.children.map((child) => extractRawLexicalText(child)).join('');
};

const extractLexicalProseText = (node: Record<string, any> | null | undefined): string => {
  if (!node || typeof node !== 'object') return '';
  const type = typeof node.type === 'string' ? node.type : '';
  if (IGNORED_NODE_TYPES.has(type)) return ' ';

  if (type === 'text' || typeof node.text === 'string') {
    const format = typeof node.format === 'number' ? node.format : 0;
    if ((format & INLINE_CODE_FORMAT) !== 0) return ' ';
    return typeof node.text === 'string' ? node.text : '';
  }

  if (type === 'link' || type === 'autolink') {
    const url = typeof node.url === 'string' ? node.url.trim() : '';
    const raw = extractRawLexicalText(node).trim();
    if (url && (raw === url || raw === url.replace(/^https?:\/\//i, ''))) return ' ';
  }

  if (!Array.isArray(node.children)) return '';
  return node.children
    .map((child) => extractLexicalProseText(child))
    .join(type === 'root' || type === 'quote' || type === 'list' ? ' ' : '');
};

const extractRawReactText = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractRawReactText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractRawReactText(node.props.children);
  }
  return '';
};

const extractReactProseText = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractReactProseText).join('');
  if (isValidElement<{ children?: ReactNode; href?: string }>(node)) {
    if (typeof node.type === 'string') {
      if (node.type === 'code' || node.type === 'pre') return ' ';
      if (node.type === 'a') {
        const href = typeof node.props.href === 'string' ? node.props.href.trim() : '';
        const raw = extractRawReactText(node.props.children).trim();
        if (href && (raw === href || raw === href.replace(/^https?:\/\//i, ''))) return ' ';
      }
    }
    return extractReactProseText(node.props.children);
  }
  return '';
};

const createDirectionOverrides = (appDir: 'ltr' | 'rtl'): Record<string, NodeRenderer> => {
  const resolveBlockDir = (children: ReactNode[] | null): 'ltr' | 'rtl' =>
    getSmartTextDirection(extractReactProseText(children)) ?? appDir;

  return {
    heading: (node, key, children) => {
      const tag = typeof node.tag === 'string' && HEADING_TAGS.has(node.tag) ? node.tag : 'h2';
      return createElement(tag, { dir: resolveBlockDir(children), key }, children);
    },
    listitem: (node, key, children) => {
      const isChecklist = node.checked !== undefined;
      const hasNestedList =
        Array.isArray(node.children) &&
        node.children.some((child: Record<string, any>) => child?.type === 'list');
      const value = typeof node.value === 'number' && node.value > 1 ? node.value : undefined;
      let cls = 'editor_listItem';
      if (hasNestedList) cls = 'editor_listItemNested';
      else if (isChecklist) {
        cls = node.checked
          ? 'editor_listItem editor_listItemChecked'
          : 'editor_listItem editor_listItemUnchecked';
      }

      return createElement(
        'li',
        {
          className: cls,
          dir: resolveBlockDir(children),
          key,
          role: isChecklist ? 'checkbox' : undefined,
          value,
        },
        children,
      );
    },
    paragraph: (node, key, children) =>
      createElement(
        'p',
        {
          dir: resolveBlockDir(children),
          key,
          style:
            typeof node.format === 'string' && node.format ? { textAlign: node.format } : undefined,
        },
        children,
      ),
    quote: (_node, key, children) =>
      createElement(
        'blockquote',
        {
          className: 'editor_quote',
          dir: resolveBlockDir(children),
          key,
        },
        children,
      ),
  };
};

const RichTextMessage = memo<RichTextMessageProps>(({ editorState }) => {
  const { i18n } = useTranslation();
  const appDir = resolveAppDirection(i18n.language);

  const value = useMemo(() => {
    if (!editorState || typeof editorState !== 'object') return null;
    if (Object.keys(editorState as Record<string, unknown>).length === 0) return null;
    return editorState as SerializedEditorState;
  }, [editorState]);

  const overrides = useMemo(() => createDirectionOverrides(appDir), [appDir]);
  const rootDir = useMemo(
    () => (value ? (getSmartTextDirection(extractLexicalProseText(value.root)) ?? appDir) : appDir),
    [appDir, value],
  );

  if (!value) return null;

  return (
    <div dir={rootDir}>
      <LexicalRenderer
        className={cx(mentionFilledClassName, styles.root)}
        extraNodes={EXTRA_NODES}
        overrides={overrides}
        style={style}
        value={value}
        variant="chat"
      />
    </div>
  );
});

RichTextMessage.displayName = 'RichTextMessage';

export default RichTextMessage;
