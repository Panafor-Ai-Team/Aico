import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from '@playwright/test';

const prompt = 'وصل شو به همین سیستم و ببین تو پوشه دانلودم چیا هست';
const documentPrompt = 'توی پوشه داکیومنتم رو همین سیستم یه فایل تستی متن بساز';
const sampleFile = 'PanaBot Download Fixture.txt';

export async function prepareDesktopFilesFixture(desktop, dir) {
  const downloads = path.join(dir, 'QA Downloads');
  await mkdir(path.join(downloads, 'Archive'), { recursive: true });
  await writeFile(path.join(downloads, sampleFile), 'sample file contents');
  const documents = path.join(dir, 'QA Documents');
  await mkdir(documents);
  await desktop.evaluate(
    ({ app }, { documents, downloads }) => {
      app.setPath('downloads', downloads);
      app.setPath('documents', documents);
    },
    { documents, downloads },
  );
}

export async function verifyDownloadsListing({ guest, page, scope, submitPrompt, terminalRun }) {
  await submitPrompt(guest, prompt);
  const listing = await terminalRun(page, scope, prompt);
  assert.match(listing.result, /QA Downloads \(2\)/u);
  await expect(guest.getByText(sampleFile, { exact: true })).toBeVisible();
  await expect(guest.getByText('Archive/', { exact: true })).toBeVisible();
  await expect(
    guest.getByText('Report-' + listing.id.slice(0, 8) + '.txt', { exact: true }),
  ).toHaveCount(0);
  console.info(
    'DOWNLOADS: used the system folder after approval and showed the list directly in chat.',
  );
}

export async function verifyDocumentCreation({
  dir,
  guest,
  page,
  scope,
  submitPrompt,
  terminalRun,
}) {
  await submitPrompt(guest, documentPrompt);
  const created = await terminalRun(page, scope, documentPrompt);
  const name = 'PanaBot-test-' + created.id.slice(0, 8) + '.txt';
  await expect(guest.getByText(name, { exact: true })).toBeVisible();
  assert.equal(
    await readFile(path.join(dir, 'QA Documents', name), 'utf8'),
    'این یک فایل متنی آزمایشی است.\n',
  );
  assert.equal(created.requests?.length ?? 0, 0);
  console.info('DOCUMENTS: created and verified a local UTF-8 file without a model request.');
}
