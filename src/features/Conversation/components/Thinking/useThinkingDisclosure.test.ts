import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useThinkingDisclosure } from './useThinkingDisclosure';

describe('thinking details', () => {
  it('stays closed during streaming and loads details only on an explicit toggle', () => {
    const onOpenChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ content, thinking }) => useThinkingDisclosure(content, thinking, onOpenChange),
      { initialProps: { content: '', thinking: false } },
    );

    rerender({ content: 'first', thinking: true });
    expect(result.current.showDetail).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();

    act(() => result.current.handleValueChange(['thinking']));
    rerender({ content: 'second', thinking: true });
    expect(result.current.showDetail).toBe(true);
    act(() => result.current.handleValueChange([]));
    rerender({ content: 'final', thinking: false });
    expect(result.current.showDetail).toBe(false);
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('keeps a user-opened panel open when thinking finishes', () => {
    const { result, rerender } = renderHook((thinking) => useThinkingDisclosure('text', thinking), {
      initialProps: true,
    });

    act(() => result.current.handleValueChange(['thinking']));
    rerender(false);
    expect(result.current.showDetail).toBe(true);
  });
});
