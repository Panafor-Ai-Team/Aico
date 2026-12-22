import { expect } from '@playwright/test';

export async function verifyFileDrop(guest, editor, draft) {
  const panel = guest.locator('.panabot-conversation');
  const chips = panel.locator('.composer-attachment');
  // A canceled OS drag may stop sending events without a final dragleave.
  await panel.evaluate((element) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['test'], 'cancel.txt'));
    element.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }),
    );
  });
  const hint = panel.locator('.panabot-drop-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveCount(0);
  await expect(chips).toHaveCount(0);
  await editor.evaluate((element) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['invalid image'], 'invalid.png'));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  const notice = panel.locator('.panabot-attachment-notice');
  await expect(notice).toBeVisible();
  await expect(notice).not.toBeEmpty();
  await expect(chips).toHaveCount(0);
  for (const target of [panel, editor]) {
    const accepted = await target.evaluate((element) => {
      const transfer = new DataTransfer();
      const png = document.createElement('canvas').toDataURL().split(',')[1];
      transfer.items.add(
        new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'drop.png', {
          type: 'image/png',
        }),
      );
      transfer.items.add(new File(['Draft attachment'], 'drop.txt', { type: 'text/plain' }));
      // On Linux the pointer can cross a child just before release, with no further dragover.
      return ['dragover', 'dragenter', 'drop'].map(
        (type) =>
          !element.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
          ),
      );
    });
    expect(accepted).toEqual([true, true, true]);
    await expect(chips).toHaveCount(2);
    await expect(notice).toHaveCount(0);
    for (const name of ['drop.png', 'drop.txt']) {
      const chip = chips.filter({ hasText: name });
      await expect(chip).toBeVisible();
      await chip.hover();
      await chip.locator('.ui-image-remove-button').click();
    }
    await expect(chips).toHaveCount(0);
    await expect(editor).toHaveText(draft);
  }
}

export async function verifyFilePicker(desktop, guest, attachment) {
  await desktop.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, attachment);
  await guest.getByRole('button', { name: 'Add to prompt', exact: true }).click();
  await guest.getByRole('menuitem', { name: 'Attach files', exact: true }).click();
  await expect(
    guest.locator('.composer-attachment').getByText('quarters.csv', { exact: true }),
  ).toBeVisible();
}
