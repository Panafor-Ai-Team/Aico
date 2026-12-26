export type PanayarHandoffMode = 'find_panayar' | 'use_prompt';

export interface PanayarWorkspaceHandoff {
  createdAt: number;
  followUpTask?: string;
  mode: PanayarHandoffMode;
  prompt?: string;
  savedConnections?: string[];
}

const HANDOFF_STORAGE_KEY = 'panayar-workspace-handoff-v1';
const HANDOFF_TTL_MS = 15 * 60 * 1000;

export const writePanayarHandoff = (
  payload: Omit<PanayarWorkspaceHandoff, 'createdAt'>,
): void => {
  try {
    const entry: PanayarWorkspaceHandoff = {
      ...payload,
      createdAt: Date.now(),
    };
    sessionStorage.setItem(HANDOFF_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage failures in private/restricted contexts
  }
};

export const peekPanayarHandoff = (): PanayarWorkspaceHandoff | null => {
  try {
    const raw = sessionStorage.getItem(HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PanayarWorkspaceHandoff;
    if (!parsed || typeof parsed !== 'object' || !parsed.mode) return null;
    if (Date.now() - (parsed.createdAt ?? 0) > HANDOFF_TTL_MS) {
      sessionStorage.removeItem(HANDOFF_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

export const clearPanayarHandoff = (): void => {
  try {
    sessionStorage.removeItem(HANDOFF_STORAGE_KEY);
  } catch {
    // ignore
  }
};

export const consumePanayarHandoff = (): PanayarWorkspaceHandoff | null => {
  const existing = peekPanayarHandoff();
  if (existing) clearPanayarHandoff();
  return existing;
};
