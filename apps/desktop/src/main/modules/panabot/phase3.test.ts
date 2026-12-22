import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PanabotFiles } from './files';
import { PanabotRepository } from './repository';
import { estimateContextUsage, executeMemoryOrHistoryTool } from './scopedMemory';
import { executeRichOutputTool } from './visualsAndDashboards';

let root: string;
const scope = { organizationId: null, ownerKey: 'phase3-owner' };

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'panabot-phase3-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('Phase 3: Multimodal files, scoped memory, HTML visuals, forms, tables, and dashboards', () => {
  it('imports drops from bytes with the same size and format checks as selected files', async () => {
    const files = new PanabotFiles(root);
    const bytes = new TextEncoder().encode('Hello');
    const text = await files.importDropped({ bytes, name: 'گزارش.txt' });
    expect(await files.excerpt(text)).toContain('Hello');
    const png = await files.importDropped({
      bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
      name: 'photo.png',
    });
    expect((await files.mediaPart(png))?.mimeType).toBe('image/png');
    for (const name of ['../test.txt', 'C:\\test.txt', 'fake.png', 'bad.exe']) {
      await expect(files.importDropped({ bytes, name })).rejects.toThrow('PANABOT_FILE_FORMAT');
    }
    await expect(
      files.importDropped({ bytes: new Uint8Array(2 * 1024 * 1024 + 1), name: 'large.txt' }),
    ).rejects.toThrow('PANABOT_FILE_SIZE');
  });

  it('imports ZIP, PNG, and rejects spoofed binary attachments, and creates binary artifacts', async () => {
    const files = new PanabotFiles(root);
    const pngPath = path.join(root, 'sample.png');
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    await writeFile(pngPath, pngBytes);
    const png = await files.importSelected(pngPath, undefined, 'Images');
    expect(png.folder).toBe('Images');
    const media = await files.mediaPart(png);
    expect(media?.dataUrl).toMatch(/^data:image\/png;base64,/);

    const zipPath = path.join(root, 'bundle.zip');
    const zipBytes = Buffer.from(zipSync({ 'src/app.ts': Buffer.from('export const x = 1;') }));
    await writeFile(zipPath, zipBytes);
    const zipAtt = await files.importSelected(zipPath);
    const preview = JSON.parse(await files.excerpt(zipAtt));
    expect(preview.format).toBe('zip_manifest');
    expect(preview.entries[0].name).toBe('src/app.ts');

    const fakePdf = path.join(root, 'spoof.pdf');
    await writeFile(fakePdf, 'NOT A PDF');
    await expect(files.importSelected(fakePdf)).rejects.toThrow('PANABOT_FILE_FORMAT');

    const artifact = await files.binaryArtifact(
      '11111111-1111-4111-8111-111111111111',
      'chart.png',
      pngBytes,
    );
    expect(artifact.name).toBe('chart.png');
    expect((await files.reportBytes(artifact)).equals(pngBytes)).toBe(true);
  });

  it('persists scoped memories, pins, reactions, context meter, visuals, tables, and dashboard cards', async () => {
    const repo = new PanabotRepository(root, scope);
    try {
      const meter = estimateContextUsage(['hello world', 'سلام دنیا'], 1000);
      expect(meter.estimatedTokens).toBeGreaterThan(0);
      expect(meter.percentUsed).toBeLessThanOrEqual(100);

      // Scoped memory save/search/delete
      const saved = JSON.parse(
        executeMemoryOrHistoryTool(
          repo.memory,
          'memory_save',
          JSON.stringify({
            content: 'Prefer Persian responses with concise tables',
            scope: 'agent',
            tags: ['style'],
          }),
          { botId: 'bot-1' },
        ),
      );
      expect(saved.status).toBe('saved');

      const found = JSON.parse(
        executeMemoryOrHistoryTool(
          repo.memory,
          'memory_search',
          JSON.stringify({ query: 'Persian', scope: 'agent' }),
          { botId: 'bot-1' },
        ),
      );
      expect(found.memories).toHaveLength(1);

      // Pins & reactions
      const pinned = repo.memory.togglePin('run-1', true);
      expect(pinned.pinned).toBe(true);
      const reacted = repo.memory.toggleReaction('run-1', '👍');
      expect(reacted.reactions).toEqual(['👍']);
      expect(repo.memory.listPinned()).toHaveLength(1);

      // Rich outputs: HTML visual, multi-field form, data table, dashboard card
      const signal = new AbortController().signal;
      const visual = await executeRichOutputTool(
        repo.richOutputs,
        'render_html_visual',
        JSON.stringify({ height: 320, html: '<div>Chart</div>', title: 'Sales Chart' }),
        { botId: 'bot-1', runId: 'run-1' },
        signal,
      );
      expect(JSON.parse(visual.text).status).toBe('rendered');
      expect(repo.richOutputs.listVisuals('run-1')).toHaveLength(1);

      const form = await executeRichOutputTool(
        repo.richOutputs,
        'ask_user_form',
        JSON.stringify({
          fields: [
            { label: 'Region', name: 'region', options: ['IR', 'EU'], type: 'select' },
            { label: 'Budget', name: 'budget', required: true, type: 'number' },
          ],
          title: 'Campaign Setup',
        }),
        { botId: 'bot-1', runId: 'run-1' },
        signal,
      );
      expect(form.formPrompt).toMatch(/^PANABOT_FORM:/);

      await executeRichOutputTool(
        repo.richOutputs,
        'data_table_manage',
        JSON.stringify({
          action: 'upsert',
          data: { mrr: 12000, team: 'Aico' },
          tableName: 'revenue',
        }),
        { botId: 'bot-1', runId: 'run-1' },
        signal,
      );
      const rows = JSON.parse(
        (
          await executeRichOutputTool(
            repo.richOutputs,
            'data_table_manage',
            JSON.stringify({ action: 'query', filter: 'aico', tableName: 'revenue' }),
            { botId: 'bot-1', runId: 'run-1' },
            signal,
          )
        ).text,
      );
      expect(rows.rows).toHaveLength(1);

      await executeRichOutputTool(
        repo.richOutputs,
        'dashboard_upsert_card',
        JSON.stringify({ config: { value: '$12k' }, kind: 'kpi', title: 'Monthly Revenue' }),
        { botId: 'bot-1', runId: 'run-1' },
        signal,
      );
      expect(repo.richOutputs.listCards()).toHaveLength(1);
    } finally {
      repo.close();
    }
  });
});
