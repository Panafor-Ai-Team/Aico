import { describe, expect, it, vi } from 'vitest';

import {
  type BrowserAutomationHandle,
  browserAutomationTools,
  executeBrowserAutomationTool,
  isBrowserAutomationTool,
  listLocalChromeTabs,
} from './tools';

function createMockHandle(): BrowserAutomationHandle {
  const tabs = [{ active: true, id: 'tab-1', title: 'Example', url: 'https://example.com' }];
  return {
    click: vi.fn(async (ref) => ({ ok: ref === 'e1', x: 100, y: 200 })),
    closeTab: vi.fn(async () => tabs),
    fill: vi.fn(async () => ({ ok: true })),
    handoffToHuman: vi.fn((reason) => ({
      origin: 'https://example.com',
      reason,
      url: 'https://example.com/login',
    })),
    listDownloads: vi.fn(() => [
      {
        completedAt: 1700000000000,
        filename: 'report.pdf',
        path: '/tmp/report.pdf',
        size: 1024,
        url: 'https://example.com/report.pdf',
      },
    ]),
    listTabs: vi.fn(() => tabs),
    navigate: vi.fn(async (url) => ({
      failed: false,
      origin: new URL(url).origin,
      title: 'Loaded',
      url,
    })),
    openTab: vi.fn(async (url) => ({ active: true, id: 'tab-2', title: 'New', url })),
    pressKey: vi.fn(async () => ({ ok: true })),
    readPage: vi.fn(async () => ({
      content: 'Welcome to Example',
      selectedText: '',
      title: 'Example',
      url: 'https://example.com',
    })),
    screenshot: vi.fn(async () => ({
      image: 'data:image/png;base64,iVBORw0KGgo=',
      title: 'Example',
      url: 'https://example.com',
    })),
    scroll: vi.fn(async () => ({ ok: true })),
    selectOption: vi.fn(async () => ({ ok: true })),
    snapshot: vi.fn(async () => ({
      snapshot: '- textbox "Email" [ref=e1]\n- button "Sign in" [ref=e2]',
      title: 'Login',
      url: 'https://example.com/login',
    })),
    switchTab: vi.fn((tabId) => ({
      active: true,
      id: tabId,
      title: 'Switched',
      url: 'https://example.com',
    })),
    waitFor: vi.fn(async () => ({ found: true })),
  };
}

describe('Phase 2: Browser automation tools & Chrome CDP discovery', () => {
  it('registers all 14 browser automation tools and validates inputs', async () => {
    expect(browserAutomationTools).toHaveLength(14);
    expect(isBrowserAutomationTool('browser_navigate')).toBe(true);
    expect(isBrowserAutomationTool('browser_click')).toBe(true);
    expect(isBrowserAutomationTool('unknown_tool')).toBe(false);

    const handle = createMockHandle();
    const signal = new AbortController().signal;

    const nav = await executeBrowserAutomationTool(
      'browser_navigate',
      JSON.stringify({ url: 'https://example.com/app' }),
      handle,
      signal,
    );
    expect(JSON.parse(nav.text)).toMatchObject({
      status: 'navigated',
      url: 'https://example.com/app',
    });

    // QA B07: a failed load must not be reported as a successful navigation.
    vi.mocked(handle.navigate).mockResolvedValueOnce({
      failed: true,
      origin: 'https://old.example',
      title: 'Yesterday',
      url: 'https://old.example/page',
    } as never);
    const failedNav = await executeBrowserAutomationTool(
      'browser_navigate',
      JSON.stringify({ url: 'https://example.com/today' }),
      handle,
      signal,
    );
    expect(JSON.parse(failedNav.text)).toMatchObject({
      failed: true,
      status: 'navigation_failed',
      url: 'https://old.example/page',
    });

    const snap = await executeBrowserAutomationTool('browser_snapshot', '{}', handle, signal);
    expect(JSON.parse(snap.text).snapshot).toContain('[ref=e1]');

    const badRef = await executeBrowserAutomationTool(
      'browser_click',
      JSON.stringify({ ref: 'invalid' }),
      handle,
      signal,
    );
    expect(JSON.parse(badRef.text)).toEqual({ status: 'invalid_arguments' });

    const shot = await executeBrowserAutomationTool('browser_screenshot', '{}', handle, signal);
    expect(shot.image).toMatch(/^data:image\/png;base64,/);
  });

  it('QA B02: mutating browser tools refuse while the human holds the browser', async () => {
    const handle = createMockHandle();
    handle.assertBotMayAct = vi.fn(() => {
      throw new Error('PANABOT_BROWSER_HUMAN_CONTROL');
    });
    const signal = new AbortController().signal;

    await expect(
      executeBrowserAutomationTool(
        'browser_navigate',
        JSON.stringify({ url: 'https://example.com/app' }),
        handle,
        signal,
      ),
    ).rejects.toThrow('PANABOT_BROWSER_HUMAN_CONTROL');
    expect(handle.navigate).not.toHaveBeenCalled();

    // Read-only tools still work during a human hold.
    const snap = await executeBrowserAutomationTool('browser_snapshot', '{}', handle, signal);
    expect(snap.text).toContain('[ref=e1]');
  });

  it('hands off login/CAPTCHA to human and fills vault secrets without leaking values', async () => {
    const handle = createMockHandle();
    const signal = new AbortController().signal;

    const handoff = await executeBrowserAutomationTool(
      'browser_request_human_handoff',
      JSON.stringify({ reason: 'Please complete 2FA sign-in' }),
      handle,
      signal,
    );
    expect(handoff.handoffQuestion).toContain('Please complete 2FA sign-in');
    expect(handle.handoffToHuman).toHaveBeenCalledOnce();

    const filled = await executeBrowserAutomationTool(
      'browser_fill_vault_secret',
      JSON.stringify({ credentialName: 'github-pass', ref: 'e1' }),
      handle,
      signal,
      { fillVaultSecret: async () => 'super-secret-password-123' },
    );
    expect(handle.fill).toHaveBeenCalledWith('e1', 'super-secret-password-123');
    expect(filled.text).not.toContain('super-secret-password-123');
    expect(JSON.parse(filled.text)).toMatchObject({ credentialName: 'github-pass', ok: true });
  });

  it('lists local Chrome CDP tabs safely from loopback', async () => {
    const mockFetch = vi.fn(async () => ({
      json: async () => [
        {
          id: '1',
          title: 'GitHub',
          type: 'page',
          url: 'https://github.com',
          webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1',
        },
        { id: '2', title: 'Extension', type: 'background_page', url: 'chrome-extension://abc' },
      ],
      ok: true,
    })) as unknown as typeof fetch;

    const tabs = await listLocalChromeTabs(9222, mockFetch);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toMatchObject({ id: '1', title: 'GitHub', url: 'https://github.com' });
  });
});
