import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useActionComposer } from './useActionComposer';

describe('manual integration composer', () => {
  it('requires an explicit recipient and review before sending exactly what was previewed', async () => {
    const api = {
      actionTargets: vi
        .fn()
        .mockResolvedValue([{ id: '42', collection: false, label: 'owner/docs' }]),
      cancelAction: vi.fn(),
      sendAction: vi.fn().mockResolvedValue({ status: 'succeeded' }),
    };
    const refresh = vi.fn();
    const scope = { ownerKey: 'viewer', organizationId: null };
    const { result } = renderHook(() =>
      useActionComposer({ api, provider: 'github', refresh, scope }),
    );
    expect(api.actionTargets).not.toHaveBeenCalled();
    await act(() => result.current.listTargets());
    expect(result.current.target).toBe('');
    expect(result.current.preview).toBeUndefined();
    act(() => {
      result.current.setTarget('42');
      result.current.setTitle('Notes');
      result.current.setBody('Review yesterday’s notes.');
    });
    await act(() => result.current.submit());
    expect(api.sendAction).not.toHaveBeenCalled();
    act(() => {
      result.current.review();
    });
    expect(result.current.chosen?.label).toBe('owner/docs');
    expect(result.current.preview).toMatchObject({
      body: 'Review yesterday’s notes.',
      provider: 'github',
      targetId: '42',
      title: 'Notes',
    });
    act(() => {
      result.current.edit();
    });
    expect(result.current.preview).toBeUndefined();
    expect(api.sendAction).not.toHaveBeenCalled();
    act(() => {
      result.current.review();
    });
    const preview = result.current.preview!;
    await act(() => result.current.submit());
    expect(refresh).toHaveBeenCalledOnce();
    expect(api.sendAction).toHaveBeenCalledOnce();
    expect(api.sendAction).toHaveBeenCalledWith({ ...preview, scope });
    expect(result.current.body).toBe('');
    expect(result.current.preview).toBeUndefined();
  });
});
