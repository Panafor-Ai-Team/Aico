import { vi } from 'vitest';

export const createBrowserMocks = () => {
  const mockBrowserWindow = {
    center: vi.fn(),
    close: vi.fn(),
    focus: vi.fn(),
    getBounds: vi.fn().mockReturnValue({ height: 600, width: 800, x: 0, y: 0 }),
    getContentBounds: vi.fn().mockReturnValue({ height: 600, width: 800 }),
    hide: vi.fn(),
    isDestroyed: vi.fn().mockReturnValue(false),
    isFocused: vi.fn().mockReturnValue(true),
    isFullScreen: vi.fn().mockReturnValue(false),
    isMaximized: vi.fn().mockReturnValue(false),
    isMinimized: vi.fn().mockReturnValue(false),
    isVisible: vi.fn().mockReturnValue(true),
    loadFile: vi.fn().mockResolvedValue(undefined),
    loadURL: vi.fn().mockResolvedValue(undefined),
    maximize: vi.fn(),
    minimize: vi.fn(),
    on: vi.fn(),
    once: vi.fn(),
    setBackgroundColor: vi.fn(),
    setBounds: vi.fn(),
    setFullScreen: vi.fn(),
    setPosition: vi.fn(),
    setTitleBarOverlay: vi.fn(),
    setVibrancy: vi.fn(),
    show: vi.fn(),
    unmaximize: vi.fn(),
    webContents: {
      ipc: { once: vi.fn() },
      openDevTools: vi.fn(),
      reloadIgnoringCache: vi.fn(),
      send: vi.fn(),
      session: {
        webRequest: {
          onBeforeSendHeaders: vi.fn(),
          onHeadersReceived: vi.fn(),
        },
      },
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    },
  };

  return {
    mockAppModule: {
      commandLine: { hasSwitch: vi.fn(() => false) },
      dock: {
        setBadge: vi.fn(),
        show: vi.fn(),
      },
      getLocale: vi.fn(() => 'en-US'),
      getPreferredSystemLanguages: vi.fn(() => ['en-US']),
      getVersion: vi.fn(() => '1.2.3'),
      setActivationPolicy: vi.fn(),
      setBadgeCount: vi.fn(),
    },
    MockBrowserWindow: vi.fn(function () {
      return mockBrowserWindow;
    }),
    mockBrowserWindow,
    mockEnv: {
      externalNavigationHosts: '',
      isDev: false,
      isLinux: false,
      isMac: false,
      isMacTahoe: false,
      isWindows: true,
    },
    mockIpcMain: {
      handle: vi.fn(),
      removeHandler: vi.fn(),
    },
    mockNativeTheme: {
      off: vi.fn(),
      on: vi.fn(),
      shouldUseDarkColors: false,
      themeSource: 'system',
    },
    mockScreen: {
      getDisplayMatching: vi.fn().mockReturnValue({
        workArea: { height: 1080, width: 1920, x: 0, y: 0 },
      }),
      getDisplayNearestPoint: vi.fn().mockReturnValue({
        workArea: { height: 1080, width: 1920, x: 0, y: 0 },
      }),
      getPrimaryDisplay: vi.fn().mockReturnValue({
        workArea: { height: 1080, width: 1920, x: 0, y: 0 },
      }),
    },
    mockShell: {
      openExternal: vi.fn().mockResolvedValue(undefined),
    },
  };
};
