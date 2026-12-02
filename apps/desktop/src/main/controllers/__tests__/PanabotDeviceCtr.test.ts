import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nativePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { App } from '@/core/App';
import { PanabotFiles } from '@/modules/panabot/files';
import type { Workspace } from '@/modules/panabot/runtime';
import type { PanabotScope } from '~common/panabot/contracts';

import PanabotDeviceCtr from '../PanabotDeviceCtr';

const native = vi.hoisted(() => ({
  choose: vi.fn(),
  getSources: vi.fn(),
  permission: vi.fn(),
  request: vi.fn(),
  save: vi.fn(),
}));
vi.mock('../PanabotCtr', () => ({ default: class PanabotCtr {} }));
vi.mock('electron', () => ({
  app: { once: vi.fn() },
  desktopCapturer: { getSources: native.getSources },
  dialog: { showOpenDialog: native.choose, showSaveDialog: native.save },
  ipcMain: { handle: vi.fn() },
  screen: { getPrimaryDisplay: () => ({ id: 1, size: { height: 200, width: 300 } }) },
}));
vi.mock('@/utils/permissions', () => ({
  getMediaAccessStatus: native.permission,
  requestScreenCaptureAccess: native.request,
}));

const scope = { organizationId: null, ownerKey: 'alice' };
const other = { organizationId: 'org', ownerKey: 'alice' };
const add = vi.fn();
const artifact = vi.fn();
const attachment = vi.fn();
let temp: string;
let ctr: PanabotDeviceCtr;
let interrupt: (scope: PanabotScope) => void;
beforeEach(async () => {
  vi.resetAllMocks();
  temp = await mkdtemp(nativePath.join(tmpdir(), 'panabot-device-ipc-'));
  const guard = {
    onWorkspaceInterrupted: (listener: typeof interrupt) => {
      interrupt = listener;
      return () => {};
    },
    withWorkspace: (chosen: PanabotScope, work: (w: Workspace, check: () => void) => unknown) =>
      work(
        {
          files: new PanabotFiles(nativePath.join(temp, chosen.organizationId ?? 'personal')),
          repo: { addAttachment: add, getArtifact: artifact, getAttachment: attachment },
          scope: chosen,
        } as unknown as Workspace,
        () => {},
      ),
  };
  ctr = new PanabotDeviceCtr({
    browserManager: { getMainWindow: () => ({ browserWindow: {} }) },
    getController: () => guard,
  } as unknown as App);
  ctr.afterAppReady();
});
afterEach(async () => {
  await rm(temp, { force: true, recursive: true });
});

describe('scope-owned native device operations', () => {
  it('retains a chosen folder only inside its workspace and invalidates it on interrupt', async () => {
    const dir = nativePath.join(temp, 'work');
    await mkdir(dir);
    await writeFile(nativePath.join(dir, 'notes.txt'), 'Fixture');
    native.choose.mockResolvedValue({ canceled: false, filePaths: [dir] });
    const selected = await ctr.chooseFolder({ scope });
    const handle = { fileId: selected!.files[0].id, folderId: selected!.id };
    expect(await ctr.folder({ scope: other })).toBeNull();
    await expect(ctr.attachFromFolder({ ...handle, scope: other })).rejects.toThrow(
      'PANABOT_FILE_HANDLE',
    );
    const imported = await ctr.attachFromFolder({ ...handle, scope });
    expect(imported.name).toBe('notes.txt');
    expect(add).toHaveBeenCalledOnce();
    interrupt(scope);
    await expect(ctr.attachFromFolder({ ...handle, scope })).rejects.toThrow('PANABOT_FILE_HANDLE');
  });

  it('does not read screen pixels after a cancelled dialog or denied OS permission', async () => {
    native.save
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValue({ canceled: false, filePath: nativePath.join(temp, 'screen.png') });
    expect(await ctr.saveScreenshot({ scope })).toBeNull();
    expect(native.permission).not.toHaveBeenCalled();
    native.permission.mockReturnValue('denied');
    native.request.mockResolvedValue(false);
    await expect(ctr.saveScreenshot({ scope })).rejects.toThrow('PANABOT_SCREEN_PERMISSION');
    expect(native.getSources).not.toHaveBeenCalled();
    expect(await readdir(temp)).toEqual([]);
  });

  it('writes the chosen screen PNG without adding a mission attachment or exposing pixel bytes', async () => {
    const bytes = Buffer.from('mock PNG fixture');
    native.permission.mockReturnValue('granted');
    native.save.mockResolvedValue({
      canceled: false,
      filePath: nativePath.join(temp, 'screen.png'),
    });
    native.getSources.mockResolvedValue([
      { display_id: '1', thumbnail: { isEmpty: () => false, toPNG: () => bytes } },
    ]);
    expect(await ctr.saveScreenshot({ scope })).toBe('screen.png');
    expect(await readFile(nativePath.join(temp, 'screen.png'))).toEqual(bytes);
    expect(add).not.toHaveBeenCalled();
  });

  it('opens no save dialog for an unknown report and exports only selected scoped artifact bytes', async () => {
    const files = new PanabotFiles(nativePath.join(temp, 'personal'));
    const report = await files.report('example-run', 'Finished local report.');
    artifact.mockReturnValueOnce(null).mockReturnValue(report);
    await expect(ctr.exportReport({ id: report.id, scope: other })).rejects.toThrow(
      'PANABOT_NOT_FOUND',
    );
    expect(native.save).not.toHaveBeenCalled();
    native.save
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValue({ canceled: false, filePath: nativePath.join(temp, 'copy.txt') });
    expect(await ctr.exportReport({ id: report.id, scope })).toBeNull();
    expect(await ctr.exportReport({ id: report.id, scope })).toBe('copy.txt');
    expect(await readFile(nativePath.join(temp, 'copy.txt'), 'utf8')).toBe(
      'Finished local report.',
    );
  });
  it('copies only scoped selected attachment bytes, preserves the original format and returns a display name', async () => {
    const files = new PanabotFiles(nativePath.join(temp, 'personal'));
    const source = nativePath.join(temp, 'records.csv');
    await writeFile(source, 'name,count\nA,2');
    const stored = await files.importSelected(source);
    attachment.mockReturnValueOnce(null).mockReturnValue(stored);
    await expect(ctr.exportAttachment({ id: stored.id, scope: other })).rejects.toThrow(
      'PANABOT_NOT_FOUND',
    );
    expect(native.save).not.toHaveBeenCalled();
    native.save.mockResolvedValueOnce({ canceled: true });
    expect(await ctr.exportAttachment({ id: stored.id, scope })).toBeNull();
    native.save.mockResolvedValueOnce({
      canceled: false,
      filePath: nativePath.join(temp, 'program.sh'),
    });
    await expect(ctr.exportAttachment({ id: stored.id, scope })).rejects.toThrow(
      'PANABOT_OUTPUT_TYPE',
    );
    native.save.mockResolvedValueOnce({
      canceled: false,
      filePath: nativePath.join(temp, 'saved.csv'),
    });
    expect(await ctr.exportAttachment({ id: stored.id, scope })).toBe('saved.csv');
    expect(await readFile(nativePath.join(temp, 'saved.csv'), 'utf8')).toBe('name,count\nA,2');
  });
});
