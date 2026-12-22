// @vitest-environment node
import { Workbook } from 'exceljs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, it } from 'vitest';

import type { OrgReportData } from './orgReportingService';
import { renderReport } from './reportExport';

const day = {
  day: '2026-01-01',
  estimated: '1',
  estimates: 1,
  micro: '9007199254740993',
  requests: 5,
  unresolved: 0,
};
const report: OrgReportData = {
  ...day,
  asOf: '2026-01-02T00:00:00Z',
  assistantRequests: null,
  breakdown: [
    {
      category: 'general',
      micro: day.micro,
      spendPercent: 100,
      requests: 5,
      budgetPercent: null,
      budgetReason: 'unverifiedCycle',
    },
  ],
  canExport: true,
  coverage: 5,
  currency: 'microUSD',
  daily: [day],
  from: day.day,
  revision: 'sample',
  roster: { members: 3, funded: 3, active: 3 },
  sample: 'settledRequests',
  scope: {
    orgId: 'org',
    teamIds: [],
    memberId: null,
    memberGeneration: null,
    organizationWide: true,
  },
  to: day.day,
  walletTokens: 'stale',
  withheld: null,
  zone: 'Asia/Tehran',
  zoneVersion: 1,
  zoneVersions: [1],
};

it('keeps π totals, estimates, daily amounts and categories exact in the workbook', async () => {
  const file = Buffer.from(await renderReport(report, 'xlsx'), 'base64');
  const book = new Workbook();
  await book.xlsx.load(Uint8Array.from(file).buffer);
  const sheet = book.worksheets[0];
  expect(sheet.getCell('B5').text).toBe('π');
  for (const cell of ['C7', 'C8', 'C10'])
    expect(sheet.getCell(cell).text).toBe('180143985094819860');
  for (const cell of ['F7', 'F8']) expect(sheet.getCell(cell).text).toBe('20');
  expect(sheet.getCell('D10').text).toBe('100%');
  expect(report.micro).toBe('9007199254740993');
});

it('embeds a readable π unit and unrounded amounts in the PDF', async () => {
  const file = Buffer.from(await renderReport(report, 'pdf'), 'base64');
  const task = getDocument({ data: new Uint8Array(file), verbosity: 0 });
  const pdf = await task.promise;
  const page = await pdf.getPage(1);
  const { items } = await page.getTextContent();
  const text = items.map((item) => ('str' in item ? item.str : '')).join(' ');
  await task.destroy();
  expect(text).toContain('π');
  expect(text).not.toContain('USD');
  expect(text.match(/180143985094819860/g)).toHaveLength(3);
  expect(text).toMatch(/Total.*\|\s*20\b/);
});
