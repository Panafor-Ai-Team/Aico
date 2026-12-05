import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from '@playwright/test';

const prompt = 'وصل شو به همین سیستم و ببین تو پوشه دانلودم چیا هست';
const sampleFile = 'PanaBot Download Fixture.txt';

export async function prepareDownloadsFixture(desktop, dir) {
  const downloads = path.join(dir, 'QA Downloads');
  await mkdir(path.join(downloads, 'Archive'), { recursive: true });
  await writeFile(path.join(downloads, sampleFile), 'sample file contents');
  await desktop.evaluate(({ app }, directory) => app.setPath('downloads', directory), downloads);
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
