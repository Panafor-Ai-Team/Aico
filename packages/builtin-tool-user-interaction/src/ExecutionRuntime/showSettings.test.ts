import { describe, expect, it } from 'vitest';

import { UserInteractionExecutor } from '../executor';
import { UserInteractionManifest } from '../manifest';
import { UserInteractionExecutionRuntime } from './index';

describe('showSettings', () => {
  const runtime = new UserInteractionExecutionRuntime();

  it('reserves settings cards for explicit action requests', async () => {
    expect(UserInteractionManifest.systemRole).toContain('Give the Settings path first');
    expect(UserInteractionManifest.systemRole).toContain('showWorkspaceActions');
    expect(UserInteractionManifest.systemRole).toContain('replyCost');
    const settings = UserInteractionManifest.api.find(({ name }) => name === 'showSettings');
    expect(settings?.description).toContain('Only when the user asks to open or change a setting');
    const result = await runtime.showSettings({ panel: 'replyCost' });
    expect(result.content).toContain('Settings → Conversation → Message Display');
    expect(result.content).toContain('Show model and token usage');
  });

  it('exposes the same inline controls on the server and client without writing settings', async () => {
    const manifest = UserInteractionManifest.api.find(({ name }) => name === 'showSettings');
    expect(manifest?.renderDisplayControl).toBe('alwaysExpand');
    const executor = new UserInteractionExecutor(runtime);
    for (const panel of [
      'replyCost',
      'messageDisplay',
      'appearance',
      'reply',
      'sending',
    ] as const) {
      const result = await runtime.showSettings({ panel });
      expect(result).toMatchObject({ state: { panel }, success: true });
      expect(result.content).toContain('No preference has been changed');
      expect(await executor.showSettings({ panel })).toEqual(result);
    }
  });

  it('trims a settings keyword for local lookup', async () => {
    expect(await runtime.showSettings({ panel: 'search', query: '  حافظه ' })).toMatchObject({
      state: { panel: 'search', query: 'حافظه' },
      success: true,
    });
  });

  it.each([
    { panel: 'wallet' },
    { panel: 'search', query: '  ' },
    { panel: 'search', query: 'x'.repeat(81) },
    { panel: 'messageDisplay', showMessageUsage: true },
    { panel: 'appearance', userId: 'someone' },
    { panel: 'sending', url: '/unknown' },
  ])('rejects unsupported input %j', async (args) => {
    expect(await runtime.showSettings(args)).toMatchObject({ success: false });
  });
});

describe('workspace actions', () => {
  const runtime = new UserInteractionExecutionRuntime();
  it('only passes a named destination to the client', async () => {
    const executor = new UserInteractionExecutor(runtime);
    const result = await executor.showWorkspaceActions({ area: 'wallet' });
    expect(result).toMatchObject({ state: { area: 'wallet' }, success: true });
    expect(await runtime.showWorkspaceActions({ area: 'tasks', url: '/other' })).toMatchObject({
      success: false,
    });
    expect(await runtime.showWorkspaceActions({ area: 'delete' })).toMatchObject({
      success: false,
    });
  });
});
