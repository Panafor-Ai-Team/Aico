import { usdFromMicroUsd, walletTokensFromMicroUsd } from '@lobechat/business-const';
import { TRPCError } from '@trpc/server';

import { audit } from '@/database/models/organization/governance';
import type { LobeChatDatabase } from '@/database/type';

import {
  denyReport,
  type OrgReportData,
  readOrgReport,
  type ReportAccess,
  type ReportInput,
} from './orgReportingService';

function rows(report: OrgReportData) {
  const {
    from,
    to,
    zone,
    zoneVersion,
    revision,
    requests,
    micro,
    unresolved,
    estimated,
    estimates,
    scope,
  } = report;
  const usd = report.displayUnit === 'usd';
  const amount = usd ? usdFromMicroUsd : walletTokensFromMicroUsd;
  return [
    ['Organization usage', from, to],
    ['Scope', scope.orgId, scope.teamIds.join(', ') || 'Organization', scope.memberId ?? ''],
    ['Authorization day', zone, 'Zone version', zoneVersion],
    ['Revision', revision],
    ['Unit', usd ? 'USD' : 'π', 'As of', report.asOf],
    ['Day', 'Settled requests', 'Billed', 'Unresolved', 'Estimates', 'Estimated cost'],
    ['Total', requests, amount(micro), unresolved, estimates, amount(estimated)],
    ...report.daily.map((d) => [
      d.day,
      d.requests,
      amount(d.micro),
      d.unresolved,
      d.estimates,
      amount(d.estimated),
    ]),
    ['Categories', report.withheld ?? ''],
    ...report.breakdown.map((c) => [
      c.category,
      c.requests,
      amount(c.micro),
      c.spendPercent === null ? '' : c.spendPercent + '%',
    ]),
    ['Classified requests', report.coverage ?? 'Withheld'],
    ['Assistant requests', report.assistantRequests ?? 'Withheld'],
    ...(!scope.memberId
      ? [
          [
            'Current members',
            report.roster.members,
            'Funded',
            report.roster.funded,
            'Active',
            report.roster.active,
          ],
        ]
      : []),
  ];
}

export async function renderReport(report: OrgReportData, format: 'pdf' | 'xlsx') {
  if (format === 'xlsx') {
    const { Workbook } = await import('exceljs');
    const book = new Workbook();
    const sheet = book.addWorksheet('Usage');
    sheet.addRows(rows(report));
    sheet.columns.forEach((column, index) => {
      column.width = index === 1 ? 70 : 26;
    });
    sheet.getRow(1).font = { bold: true, size: 16 };
    sheet.getRow(6).font = { bold: true };
    return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
  }
  const { default: PDFDocument } = await import('pdfkit');
  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  const chunks: Buffer[] = [];
  const output = new Promise<string>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
  });
  rows(report).forEach((row, index) => {
    doc
      .font(index === 0 || index === 5 ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(index === 0 ? 16 : 10);
    if (row[0] === 'Unit' && row[1] === 'π') {
      // PDFKit forces WinAnsi on standard fonts. Use Symbol's native encoding
      // for π (code 0x70) and align with Helvetica's 718/1000 em ascender.
      const symbol = doc.ref({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Symbol' });
      symbol.end(undefined);
      doc.page.fonts.WalletSymbol = symbol;
      const prefix = 'Unit    |    ';
      doc
        .save()
        .translate(doc.x + doc.widthOfString(prefix), doc.y + 7.18)
        .scale(1, -1)
        .addContent('BT /WalletSymbol 10 Tf (p) Tj ET')
        .restore();
      doc.text(prefix + '      Wallet tokens    |    ' + row.slice(2).join('    |    '), {
        paragraphGap: 6,
      });
      return;
    }
    doc.text(row.join('    |    '), { paragraphGap: 6 });
  });
  doc.end();
  return output;
}

// No reusable download URL or stored artifact. Validate the cited revision
// before rendering and again immediately before returning the bytes.
export async function exportReport(
  db: LobeChatDatabase,
  userId: string,
  input: ReportInput,
  revision: string,
  format: 'pdf' | 'xlsx',
) {
  const read = async (original?: ReportAccess['actor']) =>
    db.transaction(async (tx) => {
      const { report, access } = await readOrgReport(tx, userId, input);
      if (!report.canExport) denyReport();
      if (report.revision !== revision)
        throw new TRPCError({ code: 'CONFLICT', message: 'REPORT_CHANGED' });
      if (original) {
        if (
          access.actor.id !== original.id ||
          access.actor.generation !== original.generation ||
          access.actor.role !== original.role
        )
          denyReport();
        await audit(tx, input.orgId, access.actor.id, 'report.' + format, revision, input.teamId);
      }
      return { report, access };
    });
  const { report, access } = await read();
  const data = await renderReport(report, format);
  await read(access.actor);
  return { data, format, revision };
}
