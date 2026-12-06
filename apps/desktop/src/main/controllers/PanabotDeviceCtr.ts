import path from 'node:path';

import { app, dialog } from 'electron';

import type { SelectedFolder } from '@/modules/panabot/device/folder';
import type { NativeDictation } from '@/modules/panabot/device/speech';
import type { PanabotScope } from '~common/panabot/contracts';
import type { PanabotDeviceBridge } from '~common/panabot/device';

import { ControllerModule, IpcMethod } from './index';
import PanabotCtr from './PanabotCtr';

type Request<K extends keyof PanabotDeviceBridge> = Parameters<PanabotDeviceBridge[K]>[0];
const workspaceKey = (scope: PanabotScope) =>
  JSON.stringify([scope.ownerKey, scope.organizationId]);

export default class PanabotDeviceCtr extends ControllerModule implements PanabotDeviceBridge {
  static override readonly groupName = 'panabotDevice';
  private folders = new Map<string, SelectedFolder>();
  private choices = new Map<string, symbol>();
  private voice?: Promise<NativeDictation>;
  private dictating?: { abort: AbortController; id: string; key: string };

  private getVoice() {
    this.voice ??= import('@/modules/panabot/device/speech')
      .then(
        ({ engineCandidates, NativeDictation }) =>
          new NativeDictation(
            engineCandidates(process.resourcesPath),
            path.join(app.getPath('userData'), 'panabot', 'voice'),
          ),
      )
      .catch((error) => {
        this.voice = undefined;
        throw error;
      });
    return this.voice;
  }

  private get guard() {
    return this.app.getController(PanabotCtr);
  }
  private get window() {
    return this.app.browserManager.getMainWindow().browserWindow;
  }

  afterAppReady() {
    const unsubscribe = this.guard.onWorkspaceInterrupted((scope) => {
      const key = workspaceKey(scope);
      if (this.dictating?.key === key) this.dictating.abort.abort();
      this.folders.delete(key);
      this.choices.delete(key);
    });
    app.once('before-quit', () => {
      this.dictating?.abort.abort();
      unsubscribe();
      this.folders.clear();
      this.choices.clear();
    });
  }

  @IpcMethod()
  dictationStatus(input: Request<'dictationStatus'>) {
    return this.guard.withWorkspace(input?.scope, async () => (await this.getVoice()).status());
  }

  @IpcMethod()
  chooseVoiceModel(input: Request<'chooseVoiceModel'>) {
    return this.guard.withWorkspace(input?.scope, async (_workspace, check) => {
      const chosen = await dialog.showOpenDialog(this.window, {
        filters: [{ extensions: ['bin'], name: 'Whisper ggml-tiny-q5_1' }],
        properties: ['openFile'],
      });
      check();
      if (chosen.canceled || chosen.filePaths.length !== 1) return false;
      await (await this.getVoice()).install(chosen.filePaths[0], check);
      return true;
    });
  }

  @IpcMethod()
  async transcribe(input: Request<'transcribe'>) {
    this.guard.assertCaller();
    if (!input?.scope || typeof input.id !== 'string' || input.id.length !== 36)
      throw new Error('PANABOT_INVALID_INPUT');
    if (this.dictating) throw new Error('PANABOT_VOICE_BUSY');
    // Register before the first await so leaving the workspace cancels even a pending authorization.
    const job = { abort: new AbortController(), id: input.id, key: workspaceKey(input.scope) };
    this.dictating = job;
    try {
      return await this.guard.withWorkspace(input.scope, async (_workspace, check) => {
        const { readId } = await import('@/modules/panabot/validation');
        readId(input.id);
        const voice = await this.getVoice();
        check();
        job.abort.signal.throwIfAborted();
        return voice.transcribe(input.audio, input.language, job.abort.signal);
      });
    } finally {
      if (this.dictating === job) this.dictating = undefined;
    }
  }

  @IpcMethod()
  async cancelDictation(input: Request<'cancelDictation'>) {
    this.guard.assertCaller();
    if (
      this.dictating &&
      input?.scope &&
      this.dictating.id === input.id &&
      this.dictating.key === workspaceKey(input.scope)
    )
      this.dictating.abort.abort();
  }

  @IpcMethod()
  folder(input: Request<'folder'>) {
    return this.guard.withWorkspace(
      input?.scope,
      ({ scope }) => this.folders.get(workspaceKey(scope))?.publicFolder ?? null,
    );
  }

  @IpcMethod()
  chooseFolder(input: Request<'chooseFolder'>) {
    return this.guard.withWorkspace(input?.scope, async ({ scope }, check) => {
      const key = workspaceKey(scope);
      const request = Symbol();
      this.choices.set(key, request);
      const choice = await dialog.showOpenDialog(this.window, { properties: ['openDirectory'] });
      check();
      if (choice.canceled || choice.filePaths.length !== 1) return null;
      const { SelectedFolder } = await import('@/modules/panabot/device/folder');
      const folder = await SelectedFolder.open(choice.filePaths[0]);
      check();
      if (this.choices.get(key) !== request) throw new Error('PANABOT_FOLDER_CHANGED');
      this.folders.set(key, folder);
      return folder.publicFolder;
    });
  }

  @IpcMethod()
  attachFromFolder(input: Request<'attachFromFolder'>) {
    return this.guard.withWorkspace(input?.scope, async ({ files, repo, scope }, check) => {
      const { readId } = await import('@/modules/panabot/validation');
      const key = workspaceKey(scope);
      const folder = this.folders.get(key);
      if (!folder) throw new Error('PANABOT_FILE_HANDLE');
      const entry = await folder.resolve(readId(input.folderId), readId(input.fileId));
      check();
      const file = await files.importSelected(entry.path, entry.identity);
      try {
        check();
        if (this.folders.get(key) !== folder) throw new Error('PANABOT_FOLDER_CHANGED');
        repo.addAttachment(file);
        return file;
      } catch (error) {
        await files.discard(file.id, 'attachment');
        throw error;
      }
    });
  }

  @IpcMethod()
  exportReport(input: Request<'exportReport'>) {
    return this.saveCopy(input, 'report');
  }

  @IpcMethod()
  exportAttachment(input: Request<'exportAttachment'>) {
    return this.saveCopy(input, 'attachment');
  }

  private saveCopy(input: Request<'exportReport'>, kind: 'attachment' | 'report') {
    return this.guard.withWorkspace(input?.scope, async ({ files, repo }, check) => {
      const [{ readId }, { saveNativeOutput }] = await Promise.all([
        import('@/modules/panabot/validation'),
        import('@/modules/panabot/device/output'),
      ]);
      const id = readId(input.id);
      const item = kind === 'report' ? repo.getArtifact(id) : repo.getAttachment(id);
      if (!item) throw new Error('PANABOT_NOT_FOUND');
      const extension = path.extname(item.name).toLowerCase();
      check();
      const destination = await dialog.showSaveDialog(this.window, {
        defaultPath: path.basename(item.name),
        filters: [{ extensions: [extension.slice(1)], name: extension.slice(1).toUpperCase() }],
      });
      check();
      if (destination.canceled || !destination.filePath) return null;
      const bytes =
        kind === 'report' ? await files.reportBytes(item) : await files.attachmentBytes(id);
      if (bytes.byteLength !== item.size) throw new Error('PANABOT_FILE_CHANGED');
      check();
      return saveNativeOutput(destination.filePath, extension, bytes, check);
    });
  }

  @IpcMethod()
  saveScreenshot(input: Request<'saveScreenshot'>) {
    return this.guard.withWorkspace(input?.scope, async (_workspace, check) => {
      const [
        { saveNativeOutput },
        { getMediaAccessStatus, requestScreenCaptureAccess },
        { capturePrimaryDisplay },
      ] = await Promise.all([
        import('@/modules/panabot/device/output'),
        import('@/utils/permissions'),
        import('@/modules/panabot/device/capture'),
      ]);
      check();
      const selection = await dialog.showSaveDialog(this.window, {
        defaultPath: 'PanaBot-' + new Date().toISOString().slice(0, 10) + '.png',
        filters: [{ extensions: ['png'], name: 'PNG' }],
      });
      check();
      if (selection.canceled || !selection.filePath) return null;
      if (getMediaAccessStatus('screen') !== 'granted' && !(await requestScreenCaptureAccess()))
        throw new Error('PANABOT_SCREEN_PERMISSION');
      check();
      // Screen pixels go directly to the user's chosen PNG. They never cross IPC or enter run context.
      return saveNativeOutput(
        selection.filePath,
        '.png',
        await capturePrimaryDisplay(check),
        check,
      );
    });
  }
}
