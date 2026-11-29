import type { PanabotAttachment, PanabotScope } from './contracts';

export interface PanabotFolder {
  files: { id: string; name: string; size: number }[];
  id: string;
  name: string;
  truncated: boolean;
}

export interface PanabotDeviceBridge {
  attachFromFolder: (request: {
    fileId: string;
    folderId: string;
    scope: PanabotScope;
  }) => Promise<PanabotAttachment>;
  cancelDictation: (request: { id: string; scope: PanabotScope }) => Promise<void>;
  chooseFolder: (request: { scope: PanabotScope }) => Promise<PanabotFolder | null>;
  chooseVoiceModel: (request: { scope: PanabotScope }) => Promise<boolean>;
  dictationStatus: (request: {
    scope: PanabotScope;
  }) => Promise<{ engine: boolean; model: boolean }>;
  exportAttachment: (request: { id: string; scope: PanabotScope }) => Promise<string | null>;
  exportReport: (request: { id: string; scope: PanabotScope }) => Promise<string | null>;
  folder: (request: { scope: PanabotScope }) => Promise<PanabotFolder | null>;
  saveScreenshot: (request: { scope: PanabotScope }) => Promise<string | null>;
  transcribe: (request: {
    audio: Uint8Array;
    id: string;
    language: string;
    scope: PanabotScope;
  }) => Promise<string>;
}
