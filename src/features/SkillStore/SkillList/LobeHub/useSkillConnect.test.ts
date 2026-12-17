/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ComposioServerStatus } from '@/store/tool/slices/composioStore';
import { LobehubSkillStatus } from '@/store/tool/slices/lobehubSkillStore/types';
import type { ConnectorActionError } from '@/utils/connectorActionError';
import { stashPendingSkillOAuthPopup } from '@/utils/oauthPopup';

import { useSkillConnect } from './useSkillConnect';

const mocks = vi.hoisted(() => {
  const toolState = {
    checkLobehubSkillStatus: vi.fn(),
    composioServerErrors: {} as Record<string, ConnectorActionError | undefined>,
    composioServers: [] as Array<{ identifier: string; status: string }>,
    createComposioConnection: vi.fn(),
    getLobehubSkillAuthorizeUrl: vi.fn(),
    lobehubSkillServers: [] as Array<{
      identifier: string;
      isConnected: boolean;
      name: string;
      status: string;
    }>,
    reauthorizeComposioConnection: vi.fn(),
    refreshComposioConnectionStatus: vi.fn(),
    removeComposioConnection: vi.fn(),
    revokeLobehubSkill: vi.fn(),
    setComposioServerError: vi.fn(),
  };

  const useToolStore = Object.assign(
    vi.fn(<T>(selector: (state: typeof toolState) => T): T => selector(toolState)),
    {
      getState: vi.fn(() => toolState),
    },
  );

  return {
    toastError: vi.fn(),
    toolState,
    useToolStore,
    userState: { userId: 'user-id' },
  };
});

vi.mock('@lobehub/ui', () => ({
  toast: {
    error: mocks.toastError,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params?.reason ? `${key}:${String(params.reason)}` : key,
  }),
}));

vi.mock('@/store/tool', () => ({
  useToolStore: mocks.useToolStore,
}));

vi.mock('@/store/tool/selectors', () => ({
  composioStoreSelectors: {
    getServerByIdentifier:
      (identifier: string) =>
      (
        state: typeof mocks.toolState,
      ): (typeof mocks.toolState.composioServers)[number] | undefined =>
        state.composioServers.find((server) => server.identifier === identifier),
    getServerError:
      (identifier: string) =>
      (state: typeof mocks.toolState): ConnectorActionError | undefined =>
        state.composioServerErrors[identifier],
  },
  lobehubSkillStoreSelectors: {
    getServerByIdentifier:
      (identifier: string) =>
      (
        state: typeof mocks.toolState,
      ): (typeof mocks.toolState.lobehubSkillServers)[number] | undefined =>
        state.lobehubSkillServers.find((server) => server.identifier === identifier),
  },
}));

vi.mock('@/store/user', () => ({
  useUserStore: <T>(selector: (state: typeof mocks.userState) => T): T => selector(mocks.userState),
}));

vi.mock('@/store/user/selectors', () => ({
  userProfileSelectors: {
    userId: (state: typeof mocks.userState) => state.userId,
  },
}));

describe('useSkillConnect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    mocks.toolState.composioServers = [];
    mocks.toolState.composioServerErrors = {};
    mocks.toolState.lobehubSkillServers = [];
    mocks.userState.userId = 'user-id';
    stashPendingSkillOAuthPopup('reset', null);
  });

  it('keeps a LobeHub connector selected when revoke does not change its connected status', async () => {
    mocks.toolState.lobehubSkillServers = [
      {
        identifier: 'notion',
        isConnected: true,
        name: 'Notion',
        status: LobehubSkillStatus.CONNECTED,
      },
    ];
    mocks.toolState.revokeLobehubSkill.mockResolvedValue(undefined);

    const { result } = renderHook(() => useSkillConnect({ identifier: 'notion', type: 'lobehub' }));

    let disconnected = true;
    await act(async () => {
      disconnected = await result.current.handleDisconnect();
    });

    expect(mocks.toolState.revokeLobehubSkill).toHaveBeenCalledWith('notion');
    expect(disconnected).toBe(false);
  });

  it('reports a LobeHub connector as disconnected after revoke updates the latest store state', async () => {
    mocks.toolState.lobehubSkillServers = [
      {
        identifier: 'notion',
        isConnected: true,
        name: 'Notion',
        status: LobehubSkillStatus.CONNECTED,
      },
    ];
    mocks.toolState.revokeLobehubSkill.mockImplementation(async () => {
      mocks.toolState.lobehubSkillServers[0].status = LobehubSkillStatus.NOT_CONNECTED;
      mocks.toolState.lobehubSkillServers[0].isConnected = false;
    });

    const { result } = renderHook(() => useSkillConnect({ identifier: 'notion', type: 'lobehub' }));

    let disconnected = false;
    await act(async () => {
      disconnected = await result.current.handleDisconnect();
    });

    expect(disconnected).toBe(true);
  });

  it('keeps a Composio connector selected when removal leaves the latest account active', async () => {
    mocks.toolState.composioServers = [
      {
        identifier: 'slack',
        status: ComposioServerStatus.ACTIVE,
      },
    ];
    mocks.toolState.removeComposioConnection.mockResolvedValue(undefined);

    const { result } = renderHook(() => useSkillConnect({ identifier: 'slack', type: 'composio' }));

    let disconnected = true;
    await act(async () => {
      disconnected = await result.current.handleDisconnect();
    });

    expect(mocks.toolState.removeComposioConnection).toHaveBeenCalledWith('slack');
    expect(disconnected).toBe(false);
  });

  it('reports a Composio connector as disconnected once the active account is gone', async () => {
    mocks.toolState.composioServers = [
      {
        identifier: 'slack',
        status: ComposioServerStatus.ACTIVE,
      },
    ];
    mocks.toolState.removeComposioConnection.mockImplementation(async () => {
      mocks.toolState.composioServers = [];
    });

    const { result } = renderHook(() => useSkillConnect({ identifier: 'slack', type: 'composio' }));

    let disconnected = false;
    await act(async () => {
      disconnected = await result.current.handleDisconnect();
    });

    expect(disconnected).toBe(true);
  });

  it('opens the OAuth popup synchronously before creating a Composio connection and navigates it', async () => {
    const popup = {
      close: vi.fn(),
      closed: false,
      focus: vi.fn(),
      location: { href: 'about:blank' },
    } as unknown as Window;
    const callOrder: string[] = [];
    vi.spyOn(window, 'open').mockImplementation(() => {
      callOrder.push('window.open');
      return popup;
    });
    mocks.toolState.createComposioConnection.mockImplementation(async () => {
      callOrder.push('createComposioConnection');
      return {
        identifier: 'gmail',
        redirectUrl: 'https://backend.composio.dev/oauth/gmail',
        status: ComposioServerStatus.PENDING_AUTH,
      };
    });

    const { result } = renderHook(() =>
      useSkillConnect({ identifier: 'gmail', serverName: 'Gmail', type: 'composio' }),
    );

    await act(async () => {
      await result.current.handleConnect();
    });

    expect(callOrder).toEqual(['window.open', 'createComposioConnection']);
    expect(popup.location.href).toBe('https://backend.composio.dev/oauth/gmail');
  });

  it('re-authorizes a stale PENDING_AUTH Composio connection instead of silently returning', async () => {
    const popup = {
      close: vi.fn(),
      closed: false,
      focus: vi.fn(),
      location: { href: 'about:blank' },
    } as unknown as Window;
    stashPendingSkillOAuthPopup('gmail', popup);
    mocks.toolState.composioServers = [
      {
        identifier: 'gmail',
        status: ComposioServerStatus.PENDING_AUTH,
      },
    ];
    mocks.toolState.reauthorizeComposioConnection.mockResolvedValue({
      identifier: 'gmail',
      redirectUrl: 'https://backend.composio.dev/oauth/reauth',
      status: ComposioServerStatus.PENDING_AUTH,
    });

    const { result } = renderHook(() =>
      useSkillConnect({ identifier: 'gmail', serverName: 'Gmail', type: 'composio' }),
    );

    await act(async () => {
      await result.current.handleConnect();
    });

    expect(mocks.toolState.reauthorizeComposioConnection).toHaveBeenCalledWith('gmail');
    expect(mocks.toolState.createComposioConnection).not.toHaveBeenCalled();
    expect(popup.location.href).toBe('https://backend.composio.dev/oauth/reauth');
  });

  it('closes the pre-opened popup and shows a toast when Composio connection creation fails', async () => {
    const popup = {
      close: vi.fn(),
      closed: false,
      focus: vi.fn(),
      location: { href: 'about:blank' },
    } as unknown as Window;
    vi.spyOn(window, 'open').mockReturnValue(popup);
    mocks.toolState.createComposioConnection.mockImplementation(async () => {
      mocks.toolState.composioServerErrors.gmail = {
        action: 'connect',
        code: 'BAD_REQUEST',
        message: 'Composio auth config unavailable',
      };
      return undefined;
    });

    const { result } = renderHook(() =>
      useSkillConnect({ identifier: 'gmail', serverName: 'Gmail', type: 'composio' }),
    );

    await act(async () => {
      await result.current.handleConnect();
    });

    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(
      'tools.connectorFeedback.connectFailed:Composio auth config unavailable',
    );
  });

  it('reports POPUP_BLOCKED when the browser blocks opening the OAuth window on web', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    mocks.toolState.createComposioConnection.mockResolvedValue({
      identifier: 'gmail',
      redirectUrl: 'https://backend.composio.dev/oauth/gmail',
      status: ComposioServerStatus.PENDING_AUTH,
    });

    const { result } = renderHook(() =>
      useSkillConnect({ identifier: 'gmail', serverName: 'Gmail', type: 'composio' }),
    );

    await act(async () => {
      await result.current.handleConnect();
    });

    expect(mocks.toolState.setComposioServerError).toHaveBeenCalledWith('gmail', {
      action: 'connect',
      code: 'POPUP_BLOCKED',
      message: 'connector.add.popupBlocked',
    });
    expect(mocks.toastError).toHaveBeenCalledWith('connector.add.popupBlocked');
    expect(result.current.isConnecting).toBe(false);
  });
});
