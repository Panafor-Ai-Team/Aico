'use client';

import { COMPOSIO_APP_TYPES, getLobehubSkillProviderById, isDesktop } from '@lobechat/const';
import { toast } from '@lobehub/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatConnectorActionError } from '@/features/Connectors/formatConnectorActionError';
import { isAuthorizedForScope } from '@/features/Settings/skill/features/connectorRowState';
import { useLobehubSkillScope } from '@/features/Settings/skill/features/useLobehubSkillScope';
import { useToolStore } from '@/store/tool';
import { composioStoreSelectors, lobehubSkillStoreSelectors } from '@/store/tool/selectors';
import { ComposioServerStatus } from '@/store/tool/slices/composioStore';
import { LobehubSkillStatus } from '@/store/tool/slices/lobehubSkillStore/types';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';
import { toConnectorActionError } from '@/utils/connectorActionError';
import {
  closeSkillOAuthPopup,
  navigateSkillOAuthPopup,
  openSkillOAuthPopup,
  takePendingSkillOAuthPopup,
} from '@/utils/oauthPopup';

const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 15_000;

interface UseSkillConnectOptions {
  identifier: string;
  serverName?: string;
  type: 'composio' | 'lobehub';
}

export const useSkillConnect = ({ identifier, serverName, type }: UseSkillConnectOptions) => {
  const { t: tSetting } = useTranslation('setting');
  const { t: tTool } = useTranslation('tool');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isWaitingAuth, setIsWaitingAuth] = useState(false);

  const oauthWindowRef = useRef<Window | null>(null);
  const windowCheckIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // LobeHub skill hooks
  const checkLobehubStatus = useToolStore((s) => s.checkLobehubSkillStatus);
  const revokeLobehubConnect = useToolStore((s) => s.revokeLobehubSkill);
  const getAuthorizeUrl = useToolStore((s) => s.getLobehubSkillAuthorizeUrl);
  const lobehubServer = useToolStore(lobehubSkillStoreSelectors.getServerByIdentifier(identifier));
  // A workspace's LobeHub Skill connection serves every member, so only its
  // admins may connect, replace or disconnect it; callers disable their
  // controls with `canManage` and this hook refuses on its own as well.
  const scope = useLobehubSkillScope(
    type === 'lobehub' ? lobehubServer : undefined,
    serverName ?? identifier,
  );
  const canManage = type !== 'lobehub' || scope.canManage;

  // Composio hooks
  const userId = useUserStore(userProfileSelectors.userId);
  const createComposioConnection = useToolStore((s) => s.createComposioConnection);
  const reauthorizeComposioConnection = useToolStore((s) => s.reauthorizeComposioConnection);
  const refreshComposioConnectionStatus = useToolStore((s) => s.refreshComposioConnectionStatus);
  const removeComposioConnection = useToolStore((s) => s.removeComposioConnection);
  const setComposioServerError = useToolStore((s) => s.setComposioServerError);
  const composioServer = useToolStore(composioStoreSelectors.getServerByIdentifier(identifier));
  const composioServerError = useToolStore((s) =>
    type === 'composio' ? composioStoreSelectors.getServerError?.(identifier)(s) : undefined,
  );

  const cleanup = useCallback(() => {
    if (windowCheckIntervalRef.current) {
      clearInterval(windowCheckIntervalRef.current);
      windowCheckIntervalRef.current = null;
    }
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (pollTimeoutRef.current) {
      clearTimeout(pollTimeoutRef.current);
      pollTimeoutRef.current = null;
    }
    oauthWindowRef.current = null;
    setIsWaitingAuth(false);
  }, []);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  useEffect(() => {
    // A LobeHub row borrowing a member's authorization is already connected;
    // replacing it is done once the reference is gone.
    const connected =
      type === 'lobehub'
        ? isAuthorizedForScope(lobehubServer)
        : composioServer?.status === ComposioServerStatus.ACTIVE;

    if (connected && isWaitingAuth) {
      cleanup();
    }
  }, [type, lobehubServer, composioServer?.status, isWaitingAuth, cleanup]);

  // Listen for OAuth success message from popup window (for LobeHub skills)
  useEffect(() => {
    if (type !== 'lobehub') return;

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;

      if (
        event.data?.type === 'LOBEHUB_SKILL_AUTH_SUCCESS' &&
        event.data?.provider === identifier
      ) {
        cleanup();
        await checkLobehubStatus(identifier);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [type, identifier, cleanup, checkLobehubStatus]);

  const startFallbackPolling = useCallback(
    (serverIdOrName: string) => {
      if (pollIntervalRef.current) return;

      pollIntervalRef.current = setInterval(async () => {
        try {
          if (type === 'lobehub') {
            await checkLobehubStatus(serverIdOrName);
          } else {
            await refreshComposioConnectionStatus(serverIdOrName);
          }
        } catch (error) {
          console.error('[SkillStore] Failed to check status:', error);
        }
      }, POLL_INTERVAL_MS);

      pollTimeoutRef.current = setTimeout(() => {
        if (pollIntervalRef.current) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
        }
        setIsWaitingAuth(false);
        if (type === 'composio') {
          const latest = composioStoreSelectors.getServerByIdentifier(serverIdOrName)(
            useToolStore.getState(),
          );
          if (latest?.status !== ComposioServerStatus.ACTIVE) {
            setComposioServerError?.(serverIdOrName, {
              action: 'connect',
              code: 'AUTH_INCOMPLETE',
            });
          }
        }
      }, POLL_TIMEOUT_MS);
    },
    [type, checkLobehubStatus, refreshComposioConnectionStatus, setComposioServerError],
  );

  const startWindowMonitor = useCallback(
    (oauthWindow: Window, serverIdOrName: string) => {
      windowCheckIntervalRef.current = setInterval(async () => {
        try {
          if (oauthWindow.closed) {
            if (windowCheckIntervalRef.current) {
              clearInterval(windowCheckIntervalRef.current);
              windowCheckIntervalRef.current = null;
            }
            oauthWindowRef.current = null;
            // Check status and then settle or keep polling briefly while the callback finishes
            if (type === 'lobehub') {
              await checkLobehubStatus(serverIdOrName);
              setIsWaitingAuth(false);
            } else {
              await refreshComposioConnectionStatus(serverIdOrName);
              const latest = composioStoreSelectors.getServerByIdentifier(serverIdOrName)(
                useToolStore.getState(),
              );
              if (latest?.status === ComposioServerStatus.ACTIVE) {
                setIsWaitingAuth(false);
              } else {
                startFallbackPolling(serverIdOrName);
              }
            }
          }
        } catch {
          if (windowCheckIntervalRef.current) {
            clearInterval(windowCheckIntervalRef.current);
            windowCheckIntervalRef.current = null;
          }
          startFallbackPolling(serverIdOrName);
        }
      }, 500);
    },
    [type, checkLobehubStatus, refreshComposioConnectionStatus, startFallbackPolling],
  );

  const openOAuthWindow = useCallback(
    (redirectUrl: string, serverIdOrName: string, preopenedPopup?: Window | null) => {
      cleanup();
      setIsWaitingAuth(true);

      const oauthWindow = navigateSkillOAuthPopup(redirectUrl, preopenedPopup);
      if (oauthWindow) {
        oauthWindowRef.current = oauthWindow;
        startWindowMonitor(oauthWindow, serverIdOrName);
      } else if (isDesktop) {
        startFallbackPolling(serverIdOrName);
      } else {
        setIsWaitingAuth(false);
        const popupBlockedMessage = tTool('connector.add.popupBlocked');
        if (type === 'composio') {
          setComposioServerError?.(serverIdOrName, {
            action: 'connect',
            code: 'POPUP_BLOCKED',
            message: popupBlockedMessage,
          });
        }
        toast.error(popupBlockedMessage);
      }
    },
    [cleanup, startWindowMonitor, startFallbackPolling, tTool, type, setComposioServerError],
  );

  // Handle connect for LobeHub
  const handleLobehubConnect = useCallback(async () => {
    const stashedPopup = takePendingSkillOAuthPopup(identifier);
    if (!canManage) {
      closeSkillOAuthPopup(stashedPopup);
      return;
    }
    // A borrowed personal authorization is replaced by authorizing the
    // workspace itself; any other connected row has nothing to connect.
    if (lobehubServer?.isConnected && !lobehubServer.reference) {
      closeSkillOAuthPopup(stashedPopup);
      return;
    }

    const provider = getLobehubSkillProviderById(identifier);
    if (!provider) {
      closeSkillOAuthPopup(stashedPopup);
      return;
    }

    const popup = stashedPopup ?? openSkillOAuthPopup();
    setIsConnecting(true);
    try {
      // Skip redirectUri on desktop (app:// protocol) since the system browser can't navigate to it
      const redirectUri = window.location.protocol.startsWith('http')
        ? `${window.location.origin}/oauth/callback/success?provider=${encodeURIComponent(identifier)}`
        : undefined;
      const { authorizeUrl } = await getAuthorizeUrl(identifier, { redirectUri });
      openOAuthWindow(authorizeUrl, identifier, popup);
    } catch (error) {
      closeSkillOAuthPopup(popup);
      console.error('[SkillStore] Failed to get authorize URL:', error);
      toast.error(
        formatConnectorActionError(
          tSetting,
          toConnectorActionError('connect', error),
          serverName ?? provider.label ?? identifier,
        ),
      );
    } finally {
      setIsConnecting(false);
    }
  }, [
    identifier,
    serverName,
    lobehubServer?.isConnected,
    lobehubServer?.reference,
    canManage,
    getAuthorizeUrl,
    openOAuthWindow,
    tSetting,
  ]);

  // Handle connect for Composio
  const handleComposioConnect = useCallback(async () => {
    const stashedPopup = takePendingSkillOAuthPopup(identifier);
    if (!userId || composioServer?.status === ComposioServerStatus.ACTIVE) {
      closeSkillOAuthPopup(stashedPopup);
      return;
    }

    const appType = COMPOSIO_APP_TYPES.find((t) => t.identifier === identifier);
    const displayName = serverName ?? appType?.label ?? identifier;
    const popup = stashedPopup ?? openSkillOAuthPopup();

    setIsConnecting(true);
    try {
      const newServer = composioServer
        ? await reauthorizeComposioConnection(composioServer.identifier)
        : await createComposioConnection({
            appSlug: appType?.appSlug ?? serverName ?? identifier,
            identifier,
            label: appType?.label ?? identifier,
          });

      if (newServer) {
        if (newServer.status === ComposioServerStatus.ACTIVE) {
          closeSkillOAuthPopup(popup);
          await refreshComposioConnectionStatus(newServer.identifier);
        } else if (newServer.redirectUrl) {
          openOAuthWindow(newServer.redirectUrl, newServer.identifier, popup);
        } else {
          closeSkillOAuthPopup(popup);
        }
      } else {
        closeSkillOAuthPopup(popup);
        const latestError = composioStoreSelectors.getServerError?.(identifier)(
          useToolStore.getState(),
        );
        if (latestError) {
          toast.error(formatConnectorActionError(tSetting, latestError, displayName));
        }
      }
    } catch (error) {
      closeSkillOAuthPopup(popup);
      console.error('[SkillStore] Failed to connect server:', error);
      toast.error(
        formatConnectorActionError(tSetting, toConnectorActionError('connect', error), displayName),
      );
    } finally {
      setIsConnecting(false);
    }
  }, [
    userId,
    serverName,
    composioServer,
    identifier,
    createComposioConnection,
    reauthorizeComposioConnection,
    refreshComposioConnectionStatus,
    openOAuthWindow,
    tSetting,
  ]);

  const handleConnect = type === 'lobehub' ? handleLobehubConnect : handleComposioConnect;

  const handleDisconnect = useCallback(async () => {
    if (type === 'lobehub' && !canManage) return false;
    if (type === 'lobehub' && lobehubServer) {
      const provider = lobehubServer.identifier;
      await revokeLobehubConnect(provider);

      // The list is a replica view: `undefined` means "not loaded yet", which
      // reads the same as an empty list here (no row ⇒ not connected).
      const latestServer = (useToolStore.getState().lobehubSkillServers ?? []).find(
        (server) => server.identifier === provider,
      );

      return latestServer?.status !== LobehubSkillStatus.CONNECTED;
    } else if (type === 'composio' && composioServer) {
      const serverIdentifier = composioServer.identifier;
      await removeComposioConnection(serverIdentifier);

      const latestServer = useToolStore
        .getState()
        .composioServers.find((server) => server.identifier === serverIdentifier);

      return latestServer?.status !== ComposioServerStatus.ACTIVE;
    }

    return true;
  }, [
    type,
    canManage,
    lobehubServer,
    composioServer,
    revokeLobehubConnect,
    removeComposioConnection,
  ]);

  const isConnected =
    type === 'lobehub'
      ? lobehubServer?.status === LobehubSkillStatus.CONNECTED
      : composioServer?.status === ComposioServerStatus.ACTIVE;

  return {
    canManage,
    connectError: composioServerError,
    handleConnect,
    handleDisconnect,
    isConnected,
    isConnecting: isConnecting || isWaitingAuth,
    isReady: type === 'composio' ? Boolean(userId) : true,
    manageReason: canManage ? undefined : scope.manageReason,
  };
};
