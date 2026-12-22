import { type BrowserWindow, dialog } from 'electron';

import type { PanabotFiles } from '@/modules/panabot/files';

export async function pickAttachment(
  window: BrowserWindow,
  files: PanabotFiles,
  check: () => void,
) {
  const { attachmentExtensions, textExtensions } = await import('@/modules/panabot/files');
  check();
  const selection = await dialog.showOpenDialog(window, {
    filters: [
      { extensions: attachmentExtensions, name: 'All Supported Files' },
      { extensions: ['pdf', 'zip', ...textExtensions], name: 'Documents & Archives' },
      { extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'], name: 'Images' },
      { extensions: ['mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm'], name: 'Audio & Video' },
    ],
    properties: ['openFile'],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;
  check();
  return files.importSelected(selection.filePaths[0]);
}
