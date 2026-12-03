import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from '@playwright/test';

export async function verifyNativePanels({
  desktop,
  page,
  guest,
  dir,
  evidenceDir,
  expected,
  extension,
  scope,
  botId,
}) {
  const menu = guest.getByRole('dialog');
  const open = async (name) => {
    await guest
      .locator('nav.window-rail')
      .getByRole('button', { name: 'Settings', exact: true })
      .click();
    await menu.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close panel' })).toBeVisible();
  };
  const close = async () => {
    await page.getByRole('button', { name: 'Close panel', exact: true }).click();
    await menu.getByRole('button', { name: 'Close', exact: true }).click();
  };

  await open('Computer tools');
  await desktop.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, dir);
  await page.getByRole('button', { name: 'Choose folder', exact: true }).click();
  await page.getByRole('button', { name: 'Import file', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'quarters.csv' })).toBeVisible();
  const dest = path.join(dir, 'exported' + extension);
  const capture = path.join(dir, 'screen.png');
  const choose = (file) =>
    desktop.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: !filePath, filePath });
    }, file);
  const exportButton = page.getByRole('button', { name: 'Save to computer', exact: true });
  await choose('');
  await exportButton.click();
  await expect(exportButton).toBeEnabled();
  await assert.rejects(readFile(dest), { code: 'ENOENT' });
  await choose(dest);
  await exportButton.click();
  await expect.poll(() => readFile(dest, 'utf8').catch(() => null)).toBe(expected);
  console.info(
    'Windows: selected folder, imported CSV, cancelled export, exported report and verified its exact bytes',
  );
  await choose(capture);
  await page.getByRole('button', { name: 'Save screenshot…', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await readFile(capture).catch(() => Buffer.alloc(0))).subarray(0, 8).toString('hex'),
      { message: 'Screen capture produces a readable PNG', timeout: 15_000 },
    )
    .toBe('89504e470d0a1a0a');
  const png = await readFile(capture);
  assert(png.readUInt32BE(16) >= 640 && png.readUInt32BE(20) >= 480);
  if (evidenceDir) await writeFile(path.join(evidenceDir, 'native-desktop-capture.png'), png);
  console.info(
    'Windows: original Computer tools saved a PNG captured from the real primary display',
  );
  await close();

  const partition =
    'persist:panabot-browser-' +
    createHash('sha256')
      .update(JSON.stringify([scope.ownerKey, scope.organizationId, botId]))
      .digest('hex');
  const url = 'https://panabot-fixture.test/agenda';
  const text = 'Select this ordinary page text for the meeting.';
  // Only the remote site's bytes are simulated. The WebContentsView, app controls,
  // selection, permission checks and browser ownership are those of the installer.
  await desktop.evaluate(
    ({ session }, { partition, text, url }) => {
      session
        .fromPartition(partition)
        .protocol.handle('https', (request) =>
          request.url === url
            ? new Response('<p>' + text + '</p>', { headers: { 'Content-Type': 'text/html' } })
            : new Response('', { status: 404 }),
        );
    },
    { partition, text, url },
  );
  await open('Browser');
  const address = page.getByLabel('Website address (HTTPS)');
  const enter = page.getByRole('button', { name: 'Open site', exact: true });
  await address.fill('http://example.test/');
  await enter.click();
  await expect(page.getByText('Enter an HTTPS website address with a domain name.')).toBeVisible();
  await address.fill(url);
  await enter.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'https://panabot-fixture.test' }),
  ).toBeVisible();
  const web = desktop.windows().find((tab) => tab.url() === url);
  if (web) {
    await web.locator('p').click();
    await web.keyboard.press('Control+a');
  } else {
    await desktop.evaluate(({ webContents }, url) => {
      const view = webContents.getAllWebContents().find((item) => item.getURL() === url);
      if (!view) throw new Error('The isolated browser did not load its fixture page');
      view.focus();
      view.selectAll();
    }, url);
  }
  await page.getByRole('button', { name: 'Pass control to PanaBot' }).click();
  await page.getByRole('button', { name: 'Preview selected text' }).click();
  await expect(page.locator('blockquote')).toHaveText(text);
  await page.getByRole('button', { name: 'Take back control' }).click();
  await expect(page.getByText('You have control', { exact: true })).toBeVisible();
  await expect(page.locator('blockquote')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close browser' }).click();
  await close();
  console.info(
    'Windows: isolated browser loaded fixture HTML, rejected HTTP, handed a real selection to PanaBot and returned control',
  );
}
