import type { PanabotAttachment, PanabotScope } from './contracts';

export interface PanabotBrowserTarget {
  botId: string;
  scope: PanabotScope;
}

export interface PanabotBrowserHandle extends PanabotBrowserTarget {
  id: string;
}

export type BrowserOwner = 'human' | 'assistant';
export interface PanabotBrowserExcerpt {
  origin: string;
  text: string;
  token: string;
}
export interface PanabotBrowserState {
  failed: boolean;
  id: string;
  loading: boolean;
  origin: string;
  owner: BrowserOwner;
}

export interface PanabotViewport {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface PanabotBrowserBridge {
  attachSelection: (
    request: PanabotBrowserHandle & { token: string },
  ) => Promise<PanabotAttachment>;
  close: (request: PanabotBrowserHandle) => Promise<void>;
  control: (
    request: PanabotBrowserHandle & { owner: BrowserOwner },
  ) => Promise<PanabotBrowserState>;
  layout: (request: PanabotBrowserHandle & { bounds: PanabotViewport | null }) => Promise<void>;
  open: (request: PanabotBrowserTarget & { url: string }) => Promise<PanabotBrowserState>;
  selection: (request: PanabotBrowserHandle) => Promise<PanabotBrowserExcerpt>;
  state: (request: PanabotBrowserTarget) => Promise<PanabotBrowserState | null>;
}
