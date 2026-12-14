import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type App as AppCore } from '../../App';
import Browser, { type BrowserWindowOpts } from '../Browser';

// Use vi.hoisted to define mocks before hoisting
const {
  mockAppModule,
  mockBrowserWindow,
  mockNativeTheme,
  mockIpcMain,
  mockShell,
  mockScreen,
  MockBrowserWindow,
  mockEnv,
} = await vi.hoisted(async () => {
  const { createBrowserMocks } = await import('./testUtils');
  return createBrowserMocks();
});

// Mock electron
vi.mock('electron', () => ({
  app: mockAppModule,
  BrowserWindow: MockBrowserWindow,
  ipcMain: mockIpcMain,
  nativeTheme: mockNativeTheme,
  screen: mockScreen,
  shell: mockShell,
}));

// Mock constants
vi.mock('@/const/dir', () => ({
  buildDir: '/mock/build',
  preloadDir: '/mock/preload',
  resourcesDir: '/mock/resources',
}));

vi.mock('@/const/env', () => ({
  get DESKTOP_EXTERNAL_NAVIGATION_HOSTS() {
    return mockEnv.externalNavigationHosts;
  },
  get isDev() {
    return mockEnv.isDev;
  },
  get isLinux() {
    return mockEnv.isLinux;
  },
  get isMac() {
    return mockEnv.isMac;
  },
  get isMacTahoe() {
    return mockEnv.isMacTahoe;
  },
  get isWindows() {
    return mockEnv.isWindows;
  },
}));

vi.mock('../../../const/theme', () => ({
  BACKGROUND_DARK: '#1a1a1a',
  BACKGROUND_LIGHT: '#ffffff',
  SYMBOL_COLOR_DARK: '#ffffff',
  SYMBOL_COLOR_LIGHT: '#000000',
  THEME_CHANGE_DELAY: 0,
}));

describe('Browser', () => {
  let browser: Browser;
  let mockApp: AppCore;
  let mockStoreManagerGet: ReturnType<typeof vi.fn>;
  let mockStoreManagerSet: ReturnType<typeof vi.fn>;
  let mockRemoteServerConfigCtr: {
    getAccessToken: ReturnType<typeof vi.fn>;
    getRemoteServerConfig: ReturnType<typeof vi.fn>;
  };

  const defaultOptions: BrowserWindowOpts = {
    height: 600,
    identifier: 'test-window',
    path: '/test',
    title: 'Test Window',
    width: 800,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    // Reset mock behaviors
    mockBrowserWindow.getBounds.mockReturnValue({ height: 600, width: 800, x: 0, y: 0 });
    mockBrowserWindow.isDestroyed.mockReturnValue(false);
    mockBrowserWindow.isVisible.mockReturnValue(true);
    mockBrowserWindow.isFocused.mockReturnValue(true);
    mockBrowserWindow.isFullScreen.mockReturnValue(false);
    mockBrowserWindow.loadURL.mockResolvedValue(undefined);
    mockBrowserWindow.loadFile.mockResolvedValue(undefined);
    mockNativeTheme.shouldUseDarkColors = false;
    mockEnv.isLinux = false;
    mockEnv.isMac = false;
    mockEnv.isMacTahoe = false;
    mockEnv.isWindows = true;
    mockEnv.externalNavigationHosts = '';

    // Create mock App
    mockStoreManagerGet = vi.fn().mockReturnValue(undefined);
    mockStoreManagerSet = vi.fn();

    // Browser setup now installs protocol handlers that depend on RemoteServerConfigCtr
    mockRemoteServerConfigCtr = {
      getAccessToken: vi.fn().mockResolvedValue(null),
      getRemoteServerConfig: vi.fn().mockResolvedValue({
        remoteServerUrl: 'http://localhost:3000',
      }),
    };

    // Ensure Browser can register protocol handlers on the session
    (mockBrowserWindow.webContents.session as any).protocol = {
      handle: vi.fn(),
    };

    mockApp = {
      i18n: { ns: () => (key: string) => key },
      coreUpdateManager: {
        pauseForUnloadConfirmation: vi.fn(() => false),
        resolveUnloadConfirmation: vi.fn(() => true),
        handleUnloadPrevented: vi.fn(),
      },
      browserManager: {
        retrieveByIdentifier: vi.fn(),
      },
      buildRendererUrl: vi.fn(async (path: string) => {
        const cleanPath = path.startsWith('/') ? path : `/${path}`;
        return `http://localhost:3000${cleanPath}`;
      }),
      getController: vi.fn((ctr: any) => {
        // Only the remote server config controller is required in these unit tests
        if (ctr?.name === 'RemoteServerConfigCtr') return mockRemoteServerConfigCtr;
        throw new Error(`Unexpected controller requested in Browser tests: ${ctr?.name ?? ctr}`);
      }),
      isQuiting: false,
      nextServerUrl: 'http://localhost:3000',
      storeManager: {
        get: mockStoreManagerGet,
        set: mockStoreManagerSet,
      },
    } as unknown as AppCore;

    browser = new Browser(defaultOptions, mockApp);
    // The constructor starts the initial renderer navigation asynchronously.
    vi.spyOn(browser, 'loadUrl').mockResolvedValue(undefined as any);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('will-prevent-unload event handling', () => {
    let willPreventUnloadHandler: (e: any) => void;

    beforeEach(() => {
      // Get the will-prevent-unload handler registered during initialization
      willPreventUnloadHandler = mockBrowserWindow.webContents.on.mock.calls.find(
        (call) => call[0] === 'will-prevent-unload',
      )?.[1];
    });

    it('should call preventDefault when app is quitting', () => {
      (mockApp as any).isQuiting = true;
      const mockEvent = { preventDefault: vi.fn() };

      expect(willPreventUnloadHandler).toBeDefined();
      willPreventUnloadHandler(mockEvent);

      expect(mockEvent.preventDefault).toHaveBeenCalled();
    });

    it('should not call preventDefault when app is not quitting', () => {
      (mockApp as any).isQuiting = false;
      const mockEvent = { preventDefault: vi.fn() };

      expect(willPreventUnloadHandler).toBeDefined();
      willPreventUnloadHandler(mockEvent);

      expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    });

    it('continues a protected window close without reloading the page', () => {
      const closeHandler = mockBrowserWindow.on.mock.calls.find((call) => call[0] === 'close')?.[1];
      const event = { preventDefault: vi.fn() };
      closeHandler(event);
      willPreventUnloadHandler(event);
      mockBrowserWindow.close.mockImplementationOnce(() => {
        closeHandler(event);
        willPreventUnloadHandler(event);
      });

      browser.resolveUnloadConfirmation(true);
      browser.resolveUnloadConfirmation(true);

      expect(mockBrowserWindow.close).toHaveBeenCalledOnce();
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).not.toHaveBeenCalled();
      expect(event.preventDefault).toHaveBeenCalledOnce();
    });

    it('keeps a protected window open when closing is cancelled', () => {
      const closeHandler = mockBrowserWindow.on.mock.calls.find((call) => call[0] === 'close')?.[1];
      closeHandler({ preventDefault: vi.fn() });
      willPreventUnloadHandler({ preventDefault: vi.fn() });
      browser.resolveUnloadConfirmation(false);

      expect(mockBrowserWindow.close).not.toHaveBeenCalled();
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).not.toHaveBeenCalled();
    });

    it('requests one UI confirmation and retries only after approval', () => {
      const event = { preventDefault: vi.fn() };
      mockBrowserWindow.webContents.reloadIgnoringCache.mockImplementation(() => {
        const loadingHandler = mockBrowserWindow.webContents.on.mock.calls.find(
          (call) => call[0] === 'did-start-loading',
        )?.[1];
        loadingHandler?.();
        willPreventUnloadHandler(event);
      });
      browser.reloadIgnoringCache();
      browser.reloadIgnoringCache();
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(
        mockBrowserWindow.webContents.send.mock.calls.filter(
          ([name]) => name === 'reloadConfirmationRequested',
        ),
      ).toHaveLength(1);
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).toHaveBeenCalledOnce();
      browser.resolveUnloadConfirmation(true);
      expect(event.preventDefault).toHaveBeenCalledOnce();
      browser.resolveUnloadConfirmation(true);
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).toHaveBeenCalledTimes(2);
    });

    it('cancels a stale prompt and registers a fresh confirmation on retry', () => {
      mockApp.coreUpdateManager.pauseForUnloadConfirmation = vi.fn(() => true);
      const event = { preventDefault: vi.fn() };
      mockBrowserWindow.webContents.reloadIgnoringCache.mockImplementation(() =>
        willPreventUnloadHandler(event),
      );
      browser.reloadIgnoringCache();
      browser.cancelUnloadConfirmation();
      expect(mockBrowserWindow.webContents.send).toHaveBeenCalledWith(
        'reloadConfirmationCancelled',
        undefined,
      );
      browser.resolveUnloadConfirmation(true);
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).toHaveBeenCalledOnce();
      browser.reloadIgnoringCache();
      expect(mockApp.coreUpdateManager.pauseForUnloadConfirmation).toHaveBeenCalledTimes(2);
      browser.resolveUnloadConfirmation(true);
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).toHaveBeenCalledTimes(3);
    });

    it('keeps the page when the confirmation is dismissed', () => {
      mockBrowserWindow.webContents.reloadIgnoringCache.mockImplementation(() =>
        willPreventUnloadHandler({ preventDefault: vi.fn() }),
      );
      browser.reloadIgnoringCache();
      browser.resolveUnloadConfirmation(false);
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).toHaveBeenCalledOnce();
    });

    it('does not replace an unknown unload operation with a reload', () => {
      const event = { preventDefault: vi.fn() };
      willPreventUnloadHandler(event);
      browser.resolveUnloadConfirmation(true);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(mockBrowserWindow.webContents.send).not.toHaveBeenCalledWith(
        'reloadConfirmationRequested',
        undefined,
      );
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).not.toHaveBeenCalled();
    });

    it('does not replace a pending reload confirmation with a close', () => {
      const event = { preventDefault: vi.fn() };
      mockBrowserWindow.webContents.reloadIgnoringCache.mockImplementation(() =>
        willPreventUnloadHandler(event),
      );
      browser.reloadIgnoringCache();
      const closeEvent = { preventDefault: vi.fn() };
      const closeHandler = mockBrowserWindow.on.mock.calls.find((call) => call[0] === 'close')?.[1];
      closeHandler(closeEvent);
      expect(closeEvent.preventDefault).toHaveBeenCalledOnce();
      browser.resolveUnloadConfirmation(true);
      expect(mockBrowserWindow.webContents.reloadIgnoringCache).toHaveBeenCalledTimes(2);
      expect(mockBrowserWindow.close).not.toHaveBeenCalled();
    });

    it('silently defers automatic reloads without requesting a modal', () => {
      const event = { preventDefault: vi.fn() };
      mockBrowserWindow.webContents.reloadIgnoringCache.mockImplementationOnce(() => {
        const loadingHandler = mockBrowserWindow.webContents.on.mock.calls.find(
          (call) => call[0] === 'did-start-loading',
        )?.[1];
        loadingHandler?.();
        willPreventUnloadHandler(event);
      });
      browser.reloadIgnoringCache(false, false);
      expect(mockBrowserWindow.webContents.send).not.toHaveBeenCalledWith(
        'reloadConfirmationRequested',
        undefined,
      );
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(mockApp.coreUpdateManager.handleUnloadPrevented).toHaveBeenCalledOnce();
    });

    it('should bypass beforeunload once for a renderer OTA reload', () => {
      const reloadEvent = { preventDefault: vi.fn() };
      const laterEvent = { preventDefault: vi.fn() };
      mockBrowserWindow.webContents.reloadIgnoringCache.mockImplementationOnce(() => {
        willPreventUnloadHandler(reloadEvent);
      });

      browser.reloadIgnoringCache(true);
      willPreventUnloadHandler(laterEvent);

      expect(reloadEvent.preventDefault).toHaveBeenCalledOnce();
      expect(laterEvent.preventDefault).not.toHaveBeenCalled();
    });
  });

  describe('top-level navigation handling', () => {
    let willNavigateHandler: (event: any, url: string) => void;

    beforeEach(() => {
      willNavigateHandler = mockBrowserWindow.webContents.on.mock.calls.find(
        (call) => call[0] === 'will-navigate',
      )?.[1];
    });

    it('should open configured external navigation hosts in system browser', () => {
      mockEnv.externalNavigationHosts = 'stripe.com';
      const mockEvent = { preventDefault: vi.fn() };

      expect(willNavigateHandler).toBeDefined();
      willNavigateHandler(mockEvent, 'https://checkout.stripe.com/c/pay/session_id');

      expect(mockEvent.preventDefault).toHaveBeenCalled();
      expect(mockShell.openExternal).toHaveBeenCalledWith(
        'https://checkout.stripe.com/c/pay/session_id',
      );
    });

    it('should allow internal result routes in the app window', () => {
      mockEnv.externalNavigationHosts = 'stripe.com';
      const mockEvent = { preventDefault: vi.fn() };

      expect(willNavigateHandler).toBeDefined();
      willNavigateHandler(mockEvent, 'http://localhost:3000/payment/upgrade-success');

      expect(mockEvent.preventDefault).not.toHaveBeenCalled();
      expect(mockShell.openExternal).not.toHaveBeenCalled();
    });
  });

  describe('window open handling', () => {
    let windowOpenHandler: (details: { url: string }) => { action: string };

    beforeEach(() => {
      windowOpenHandler = mockBrowserWindow.webContents.setWindowOpenHandler.mock.calls.at(-1)?.[0];
    });

    it('should open web URLs in the system browser', () => {
      expect(windowOpenHandler).toBeDefined();

      expect(windowOpenHandler({ url: 'https://github.com/lobehub/lobehub' })).toEqual({
        action: 'deny',
      });
      expect(mockShell.openExternal).toHaveBeenCalledWith('https://github.com/lobehub/lobehub');
    });

    it('should deny renderer-origin URLs instead of handing them to the OS', () => {
      expect(windowOpenHandler({ url: 'app://renderer/acceptance/acc-1' })).toEqual({
        action: 'deny',
      });
      expect(mockShell.openExternal).not.toHaveBeenCalled();
    });
  });
});
