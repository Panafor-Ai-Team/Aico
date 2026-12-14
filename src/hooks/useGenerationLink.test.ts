import { renderHook } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { useGenerationLink } from './useGenerationLink';

const setup = (url: string) => {
  const generate = vi.fn();
  const selectModel = vi.fn();
  const setPrompt = vi.fn();
  const providers = [{ id: 'cheapvibecode', children: [{ abilities: {}, id: 'permitted' }] }];
  const options = {
    canGenerate: true,
    currentModel: 'permitted',
    currentProvider: 'cheapvibecode',
    generate,
    isModelUnavailable: false,
    providers,
    ready: false,
    selectModel,
    setPrompt,
  };
  const hook = renderHook(
    (props: typeof options) => {
      useGenerationLink(props);
      return useLocation().search;
    },
    {
      initialProps: options,
      wrapper: ({ children }: PropsWithChildren) =>
        createElement(MemoryRouter, { initialEntries: [url] }, children),
    },
  );
  return { ...hook, generate, options, selectModel, setPrompt };
};

describe('image and video generation links', () => {
  it('keeps a restricted model prompt as a draft without spending on a fallback', () => {
    const { options, generate, selectModel, setPrompt, result, rerender } = setup(
      '/video?model=restricted&prompt=100%25%20cotton&topic=example',
    );
    expect(setPrompt).not.toHaveBeenCalled();
    rerender({ ...options, ready: true });
    expect(selectModel).not.toHaveBeenCalled();
    expect(setPrompt).toHaveBeenCalledWith('100% cotton');
    expect(result.current).toBe('?topic=example');
    expect(generate).not.toHaveBeenCalled();
  });

  it('waits until the eligible selection is active and consumes the prompt exactly once', () => {
    const { options, generate, selectModel, setPrompt, result, rerender } = setup(
      '/image?model=permitted&prompt=flower',
    );
    rerender({ ...options, ready: true, currentModel: 'other' });
    expect(selectModel).toHaveBeenCalledWith('permitted', 'cheapvibecode', options.providers);
    expect(generate).not.toHaveBeenCalled();
    rerender({ ...options, ready: true });
    rerender({ ...options, ready: true });
    expect(setPrompt).toHaveBeenCalledWith('flower');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('');
  });

  it('does not submit a prompt when the payer lacks an active model', () => {
    const { options, generate, setPrompt, rerender } = setup('/video?prompt=flower');
    rerender({ ...options, ready: true, canGenerate: false });
    expect(setPrompt).not.toHaveBeenCalled();
    rerender({ ...options, ready: true, isModelUnavailable: true });
    expect(setPrompt).toHaveBeenCalledWith('flower');
    expect(generate).not.toHaveBeenCalled();
  });
});
