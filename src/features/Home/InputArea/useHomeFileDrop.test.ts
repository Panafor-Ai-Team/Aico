// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useHomeFileDrop } from './useHomeFileDrop';

const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('@/components/DragUploadZone', () => ({
  useUploadFiles: () => ({ handleUploadFiles: upload }),
}));
vi.mock('../AgentSelect/useResolvedHomeAgentId', () => ({
  useResolvedHomeAgentId: () => ({ agentId: 'test-agent' }),
}));
vi.mock('@/store/agent', () => ({ useAgentStore: () => 'test-model' }));
vi.mock('@/store/agent/selectors', () => ({ agentByIdSelectors: {} }));

function dragEvent(types: string[], files: File[] = []) {
  const target = document.createElement('div');
  return {
    currentTarget: target,
    dataTransfer: { files, items: [], types, dropEffect: 'none' },
    preventDefault: vi.fn(),
    target,
  } as unknown as React.DragEvent;
}

afterEach(() => {
  cleanup();
  upload.mockReset();
});

it('accepts desktop drags on entry and uploads a Files-only drop once', async () => {
  const { result } = renderHook(() => useHomeFileDrop(false));
  const file = new File(['text'], 'notes.txt');
  const event = dragEvent(['Files'], [file]);
  result.current.onDragEnter(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(event.dataTransfer.dropEffect).toBe('copy');
  await result.current.onDrop(event);
  expect(upload).toHaveBeenCalledExactlyOnceWith([file]);
});

it('ignores text, portaled drawers and drops when the team board hides the composer', async () => {
  const { result, rerender } = renderHook((team) => useHomeFileDrop(team), { initialProps: false });
  const text = dragEvent(['text/plain']);
  await result.current.onDrop(text);
  expect(text.preventDefault).not.toHaveBeenCalled();
  const event = dragEvent(['Files'], [new File(['x'], 'notes.txt')]);
  await result.current.onDrop({ ...event, target: document.createElement('div') });
  rerender(true);
  await result.current.onDrop(event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
});
