import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { z } from 'zod';

import type { ComputerTool } from '../device/computer';
import { isPathInside, type SystemPermissionGate } from '../device/permissions';

export interface PublishedSiteRecord {
  botId: string;
  id: string;
  publicUrl: string | null;
  slug: string;
  sourceDir: string;
  status: 'draft' | 'published';
  title: string;
  updatedAt: number;
}

export const sitePublishingTools: ComputerTool[] = [
  {
    function: {
      description:
        'Stage a static HTML/CSS/JS website directory from the agent workspace for local preview and publishing.',
      name: 'site_stage',
      parameters: {
        additionalProperties: false,
        properties: {
          slug: { type: 'string' },
          sourceDir: { type: 'string' },
          title: { type: 'string' },
        },
        required: ['slug', 'sourceDir', 'title'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Publish or update a staged static site after explicit user approval.',
      name: 'site_publish',
      parameters: {
        additionalProperties: false,
        properties: { slug: { type: 'string' } },
        required: ['slug'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'List staged and published sites in this workspace.',
      name: 'site_list',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
];

const siteToolNames = new Set(sitePublishingTools.map((t) => t.function.name));

export function isSitePublishingTool(name: string): boolean {
  return siteToolNames.has(name);
}

const mimeByExt: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

export class SitePublisherStore {
  private readonly previews = new Map<string, { server: Server; url: string }>();

  constructor(private readonly db: DatabaseSync) {}

  async stageSite(input: {
    botId: string;
    slug: string;
    sourceDir: string;
    title: string;
  }): Promise<PublishedSiteRecord> {
    const cleanSlug = input.slug
      .trim()
      .toLowerCase()
      .replaceAll(/[^a-z0-9-]/gu, '-')
      .replaceAll(/-+/gu, '-')
      .replaceAll(/^-|-$/gu, '')
      .slice(0, 64);
    if (!cleanSlug) throw new Error('PANABOT_INVALID_INPUT');
    const resolvedDir = path.resolve(input.sourceDir);
    const indexStat = await stat(path.join(resolvedDir, 'index.html')).catch(() => null);
    if (!indexStat?.isFile()) throw new Error('PANABOT_SITE_INDEX_MISSING');

    const existing = this.getBySlug(cleanSlug);
    const record: PublishedSiteRecord = {
      botId: input.botId,
      id: existing?.id ?? randomUUID(),
      publicUrl: existing?.publicUrl ?? null,
      slug: cleanSlug,
      sourceDir: resolvedDir,
      status: existing?.status ?? 'draft',
      title: input.title.trim().slice(0, 140),
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO published_sites(id, bot_id, slug, title, source_dir, public_url, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET title=excluded.title, source_dir=excluded.source_dir, updated_at=excluded.updated_at`,
      )
      .run(
        record.id,
        record.botId,
        record.slug,
        record.title,
        record.sourceDir,
        record.publicUrl,
        record.status,
        record.updatedAt,
      );
    return record;
  }

  getBySlug(slug: string): PublishedSiteRecord | null {
    const row = this.db.prepare('SELECT * FROM published_sites WHERE slug = ?').get(slug) as
      Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  listSites(): PublishedSiteRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM published_sites ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRow(r));
  }

  deleteSite(slug: string): boolean {
    const active = this.previews.get(slug);
    if (active) {
      active.server.close();
      this.previews.delete(slug);
    }
    return (
      Number(this.db.prepare('DELETE FROM published_sites WHERE slug = ?').run(slug).changes) > 0
    );
  }

  markPublished(slug: string, publicUrl: string): PublishedSiteRecord | null {
    const existing = this.getBySlug(slug);
    if (!existing) return null;
    const updatedAt = Date.now();
    this.db
      .prepare(
        "UPDATE published_sites SET status = 'published', public_url = ?, updated_at = ? WHERE slug = ?",
      )
      .run(publicUrl, updatedAt, slug);
    return { ...existing, publicUrl, status: 'published', updatedAt };
  }

  async startLocalPreview(slug: string): Promise<{ url: string }> {
    const site = this.getBySlug(slug);
    if (!site) throw new Error('PANABOT_NOT_FOUND');
    const existing = this.previews.get(slug);
    if (existing) return { url: existing.url };

    const server = createServer(async (req, res) => {
      const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/u, '');
      const filePath = path.resolve(site.sourceDir, rel);
      if (!isPathInside(filePath, site.sourceDir)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      try {
        const bytes = await readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Security-Policy': "default-src 'self' 'unsafe-inline' https: data:;",
          'Content-Type': mimeByExt[ext] ?? 'application/octet-stream',
        });
        res.end(bytes);
      } catch {
        res.writeHead(404).end('Not Found');
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const url = `http://127.0.0.1:${port}/`;
    this.previews.set(slug, { server, url });
    return { url };
  }

  async stopPreviews(): Promise<void> {
    const entries = [...this.previews.values()];
    this.previews.clear();
    await Promise.all(
      entries.map(({ server }) => new Promise<void>((resolve) => server.close(() => resolve()))),
    );
  }

  async executeTool(
    name: string,
    rawArgs: string,
    context: { botId: string; workspaceDir: string },
    gate: SystemPermissionGate | undefined,
    signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    let raw: unknown;
    try {
      raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }

    if (name === 'site_list') {
      return JSON.stringify({ sites: this.listSites() });
    }
    if (name === 'site_stage') {
      const parsed = z
        .object({
          slug: z.string().min(1).max(64),
          sourceDir: z.string().min(1).max(1024),
          title: z.string().min(1).max(140),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const resolved = path.resolve(context.workspaceDir, parsed.data.sourceDir);
      const site = await this.stageSite({
        botId: context.botId,
        slug: parsed.data.slug,
        sourceDir: resolved,
        title: parsed.data.title,
      });
      const preview = await this.startLocalPreview(site.slug);
      return JSON.stringify({ previewUrl: preview.url, site, status: 'staged' });
    }
    if (name === 'site_publish') {
      const parsed = z
        .object({ slug: z.string().min(1).max(64) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const site = this.getBySlug(parsed.data.slug);
      if (!site) return JSON.stringify({ status: 'not_found' });
      if (gate) {
        const approved = await gate.authorize(
          {
            detail: `Site: ${site.title} (${site.slug})\nSource: ${site.sourceDir}`,
            summary: `Publish static site "${site.title}"`,
            tier: 'sensitive_write',
            tool: name,
          },
          signal,
        );
        if (!approved) return JSON.stringify({ status: 'declined' });
      }
      const preview = await this.startLocalPreview(site.slug);
      const published = this.markPublished(site.slug, preview.url);
      return JSON.stringify({ site: published, status: 'published' });
    }
    return JSON.stringify({ status: 'unknown_tool' });
  }

  private mapRow(row: Record<string, unknown>): PublishedSiteRecord {
    return {
      botId: String(row.bot_id),
      id: String(row.id),
      publicUrl: row.public_url == null ? null : String(row.public_url),
      slug: String(row.slug),
      sourceDir: String(row.source_dir),
      status: String(row.status) as 'draft' | 'published',
      title: String(row.title),
      updatedAt: Number(row.updated_at),
    };
  }
}
