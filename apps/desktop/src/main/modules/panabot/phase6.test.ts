import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseNordPassCsv, syncStripeCustomers } from './crm/advancedCrm';
import { LiveVoiceController, settingsDeepLink, shouldNotifyEvent } from './desktopExtras';
import { SystemPermissionGate } from './device/permissions';
import { PanabotRepository } from './repository';

let root: string;
const scope = { organizationId: null, ownerKey: 'phase6-owner' };

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'panabot-phase6-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('Phase 6: IMAP/SMTP email, advanced CRM, static site publishing, live voice, and desktop extras', () => {
  it('stores email accounts/rules and enforces approval before SMTP dispatch', async () => {
    const repo = new PanabotRepository(root, scope);
    try {
      const account = repo.email.upsertAccount({
        address: 'ops@aico.ir',
        config: {
          imapHost: 'imap.aico.ir',
          imapPort: 993,
          smtpHost: 'smtp.aico.ir',
          smtpPort: 465,
          tls: true,
          username: 'ops@aico.ir',
        },
        label: 'Ops Inbox',
      });
      repo.email.saveRule({
        accountId: account.id,
        action: { type: 'forward_to_agent' },
        condition: { subjectIncludes: 'invoice' },
        enabled: true,
        name: 'Invoice Router',
      });
      expect(
        repo.email.matchRules(account.id, {
          from: 'billing@vendor.com',
          subject: 'March Invoice #12',
        }),
      ).toHaveLength(1);

      const approve = vi.fn(async () => false);
      const gate = new SystemPermissionGate(() => 'read_and_workspace', approve);
      const denied = JSON.parse(
        await repo.email.executeTool(
          'email_send',
          JSON.stringify({
            accountId: account.id,
            body: 'Hello',
            subject: 'Status',
            to: 'user@example.com',
          }),
          gate,
          new AbortController().signal,
          async () => ({ ok: true, status: '250 OK' }),
        ),
      );
      expect(denied.status).toBe('declined');
      expect(approve).toHaveBeenCalledOnce();
    } finally {
      repo.close();
    }
  });

  it('supports advanced CRM payment plans, financial proposals, Stripe sync, and NordPass CSV import', async () => {
    const repo = new PanabotRepository(root, scope);
    try {
      const saved = JSON.parse(
        repo.crm.executeTool(
          'crm_manage_record',
          JSON.stringify({
            action: 'upsert',
            contactId: 'contact-1',
            kind: 'proposal',
            payload: { amountUsd: 4500, installments: 3, title: 'Enterprise Renewal' },
          }),
        ),
      );
      expect(saved.record.status).toBe('pending_approval');

      const approved = repo.crm.decideProposal(saved.record.id, true);
      expect(approved?.status).toBe('approved');

      const csv = [
        'name,url,username,password,note',
        'GitHub Prod,https://github.com,ops@aico.ir,S3cr3tPass!,Main org',
        'EmptyPass,https://ignored.test,user,,skip',
      ].join('\n');
      const imported = parseNordPassCsv(csv);
      expect(imported).toHaveLength(1);
      expect(imported[0]).toMatchObject({ name: 'GitHub Prod', username: 'ops@aico.ir' });

      const mockFetch = vi.fn(async () =>
        Response.json({ data: [{ email: 'ceo@acme.test', id: 'cus_1', name: 'Acme CEO' }] }),
      ) as unknown as typeof fetch;
      const customers = await syncStripeCustomers('sk_test_123', mockFetch);
      expect(customers).toEqual([{ email: 'ceo@acme.test', id: 'cus_1', name: 'Acme CEO' }]);
    } finally {
      repo.close();
    }
  });

  it('stages, serves local preview, and publishes a static site with traversal protection and approval', async () => {
    const repo = new PanabotRepository(root, scope);
    const siteDir = path.join(root, 'landing');
    await mkdir(siteDir, { recursive: true });
    await writeFile(path.join(siteDir, 'index.html'), '<h1>PanaBot Site</h1>');

    try {
      const gate = new SystemPermissionGate(
        () => 'full_control',
        async () => true,
      );
      const staged = JSON.parse(
        await repo.sites.executeTool(
          'site_stage',
          JSON.stringify({ slug: 'aico-launch', sourceDir: 'landing', title: 'Aico Launch' }),
          { botId: 'bot-1', workspaceDir: root },
          gate,
          new AbortController().signal,
        ),
      );
      expect(staged.status).toBe('staged');
      const res = await fetch(staged.previewUrl);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('PanaBot Site');

      const published = JSON.parse(
        await repo.sites.executeTool(
          'site_publish',
          JSON.stringify({ slug: 'aico-launch' }),
          { botId: 'bot-1', workspaceDir: root },
          gate,
          new AbortController().signal,
        ),
      );
      expect(published.status).toBe('published');
      expect(published.site.publicUrl).toBe(staged.previewUrl);
    } finally {
      await repo.sites.stopPreviews();
      repo.close();
    }
  });

  it('handles live voice conversation turns, notification rules, and settings deep links', async () => {
    const voice = new LiveVoiceController();
    voice.startListening();
    expect(voice.currentState).toBe('listening');

    const turn = await voice.processUtterance(Buffer.from('pcm-audio'), {
      askAgent: async (text) => `Reply to: ${text}`,
      synthesize: async (text) => Buffer.from(`tts:${text}`),
      transcribe: async () => 'سلام پانابات',
    });
    expect(turn.transcript).toBe('سلام پانابات');
    expect(turn.reply).toBe('Reply to: سلام پانابات');
    expect(voice.currentState).toBe('listening');
    voice.interrupt();
    expect(voice.currentState).toBe('idle');

    expect(
      shouldNotifyEvent(
        [{ botId: 'bot-1', enabled: true, events: ['run_completed'], muted: true }],
        { botId: 'bot-1', kind: 'run_completed' },
      ),
    ).toBe(false);
    expect(shouldNotifyEvent([], { kind: 'approval_needed' })).toBe(true);
    expect(settingsDeepLink('computer')).toBe('panabot://settings/computer');
  });

  it('keeps user bubbles right and model bubbles left in PanaBot RTL layout', async () => {
    const { readFile } = await import('node:fs/promises');
    const css = await readFile(path.resolve(process.cwd(), 'panabot-openbot', 'embed.css'), 'utf8');
    expect(css).toContain(
      ":root[dir='rtl'] .panabot-conversation :is(.message-entry, .virtual-chat-row-activity)",
    );
    expect(css).toContain('direction: ltr;');
    expect(css).toContain('.message-entry .ui-bubble-content');
    expect(css).toContain('direction: rtl;');
    expect(css).toContain('text-align: start;');
    expect(css).toContain('.message-entry .ui-bubble-content :is(pre, code)');

    const patch = await readFile(
      path.resolve(process.cwd(), 'panabot-openbot', 'openbot-host.patch'),
      'utf8',
    );
    expect(patch).toContain('SMART_RTL_THRESHOLD = 0.3');
    expect(patch).toContain('<p dir={tokensDirection(token.tokens)}>');

    const buildScript = await readFile(
      path.resolve(process.cwd(), 'scripts', 'build-panabot-openbot.mjs'),
      'utf8',
    );
    expect(buildScript).toContain('packages/ui/src/content-direction.ts');
    expect(buildScript).toContain('packages/ui/src/features/conversation/MarkdownMessageText.tsx');
  });

  it('enforces security boundaries for fs_delete_file, site_stage, local_mcp_list_tools, and cross-table upserts', async () => {
    const os = await import('node:os');
    const { executeFilesystemTool } = await import('./device/filesystem');
    const { isPathInside, SystemPermissionGate } = await import('./device/permissions');
    const repo = new PanabotRepository(root, scope);
    const fullGate = new SystemPermissionGate(
      () => 'full_control',
      async () => true,
    );
    const noneGate = new SystemPermissionGate(
      () => 'none',
      async () => false,
    );
    try {
      // isPathInside allows legitimate `..env` filenames inside workspace while blocking `../` escape.
      expect(isPathInside(path.join(root, '..env'), root)).toBe(true);
      expect(isPathInside(path.join(root, '..', 'escape'), root)).toBe(false);

      // fs_delete_file refuses deleting home directory even under full_control.
      const homeDelete = JSON.parse(
        await executeFilesystemTool(
          'fs_delete_file',
          JSON.stringify({ path: os.homedir(), recursive: true }),
          root,
          fullGate,
          new AbortController().signal,
        ),
      );
      expect(homeDelete.status).toBe('declined');

      // site_stage refuses paths outside workspace and fails closed without permission.
      const escapedStage = JSON.parse(
        await repo.sites.executeTool(
          'site_stage',
          JSON.stringify({ slug: 'escape', sourceDir: '../outside', title: 'Escape' }),
          { botId: 'bot-1', workspaceDir: root },
          fullGate,
          new AbortController().signal,
        ),
      );
      expect(escapedStage.status).toBe('declined');

      // local_mcp_list_tools refuses when permission level is none.
      const server = repo.localMcp.upsertServer({
        config: { command: 'echo', transport: 'stdio' },
        name: 'Test MCP',
      });
      const mcpListDenied = JSON.parse(
        await repo.localMcp.executeAgentTool(
          'local_mcp_list_tools',
          JSON.stringify({ serverId: server.id }),
          noneGate,
          new AbortController().signal,
        ),
      );
      expect(mcpListDenied.status).toBe('declined');

      // RichOutputStore prevents cross-table row overwrite by reusing an ID from another table.
      const row = repo.richOutputs.upsertRow('table_a', { value: 1 });
      expect(() => repo.richOutputs.upsertRow('table_b', { value: 2 }, row.id)).toThrow(
        'PANABOT_CONFLICT',
      );
    } finally {
      repo.close();
    }
  });
});
