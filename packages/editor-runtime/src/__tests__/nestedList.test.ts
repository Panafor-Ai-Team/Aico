import { createHeadlessEditor } from '@lobehub/editor/headless';
import { expect, it } from 'vitest';

import { EditorRuntime } from '../EditorRuntime';

it('edits the text before and after a nested list without losing the subtree', async () => {
  const editor = createHeadlessEditor().kernel;
  const runtime = new EditorRuntime();
  // The headless bundle declares a distinct private DataSource class, as on the server.
  runtime.setEditor(editor as unknown as Parameters<EditorRuntime['setEditor']>[0]);
  editor.setDocument('markdown', '- Before token\n    - Nested token\n- After token\n');
  await Promise.resolve();
  expect((editor.getDocument('litexml') as unknown as string).match(/<ul\b/g)).toHaveLength(2);
  const result = await runtime.replaceText({ searchText: 'token', newText: 'changed' });
  await Promise.resolve();
  expect(result.replacementCount).toBe(3);
  const updated = editor.getDocument('litexml') as unknown as string;
  expect(updated.match(/changed/g)).toHaveLength(3);
  expect(updated.match(/<ul\b/g)).toHaveLength(2);
});
