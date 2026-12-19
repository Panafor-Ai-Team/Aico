import {
  computeDefaultEnabledOpenRouterModelIds,
  ensureOpenRouterModels,
  groupModelsByCompany,
  isCvcModelId,
  isManagedAutoModelId,
  MANAGED_EMBEDDING_MODEL,
  MANAGED_PROVIDER_ID,
} from '@lobechat/business-const';
import { normalizeModelDisplayName } from '@lobechat/const/modelDisplayName';
import { isPanaken } from '@lobechat/const/panaken';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { AiProviderModelListItem, ModelAbilities, Pricing } from 'model-bank';
import {
  AiModelSourceEnum,
  CHEAPVIBECODE_GENERATION_CATALOG_CARDS,
  normalizeAiModelType,
} from 'model-bank';

import {
  type NewOpenrouterModelCatalog,
  openrouterModelCatalog,
  openrouterModelSyncRuns,
  openrouterModelSyncState,
} from '../schemas';
import type { LobeChatDatabase } from '../type';

export type OpenRouterCatalogSyncStatus = {
  lastError: string | null;
  lastStatus: string;
  lastSyncedAt: string | null;
  lastTriggeredBy: string | null;
  modelCount: number;
};

export type OpenRouterCatalogSyncRun = {
  addedModelIds: string[];
  error: string | null;
  id: string;
  modelCount: number;
  removedModelIds: string[];
  status: string;
  syncedAt: string;
  triggeredBy: string | null;
};

export type OpenRouterCatalogModelInput = {
  abilities?: ModelAbilities;
  contextWindowTokens?: number;
  description?: string;
  displayName?: string;
  enabled?: boolean;
  id: string;
  pricing?: Pricing;
  releasedAt?: string;
  settings?: AiProviderModelListItem['settings'];
  type?: string;
  /** Extra fields preserved in payload JSON. */
  [key: string]: unknown;
};

const SYNC_STATE_ID = 'default';

// CVC has no embedding endpoint. Keep the dedicated Gemini card available before sync.
const EMBEDDING_CATALOG_CARDS: OpenRouterCatalogModelInput[] = [
  {
    // Must match `DEFAULT_EMBEDDING_MODEL`. Rate is OpenRouter's listed text input
    // price; embeddings are paid by the platform key, not metered to wallets.
    contextWindowTokens: 8192,
    description: 'Google Gemini embedding model for memory search and knowledge-base retrieval.',
    displayName: 'Gemini Embedding 2',
    id: MANAGED_EMBEDDING_MODEL,
    pricing: {
      units: [{ name: 'textInput', rate: 0.2, strategy: 'fixed', unit: 'millionTokens' }],
    },
    type: 'embedding',
  },
];

const managedGenerationCatalogCards = (): OpenRouterCatalogModelInput[] =>
  MANAGED_PROVIDER_ID === 'cheapvibecode' ? CHEAPVIBECODE_GENERATION_CATALOG_CARDS : [];

// Keep media rows for history and rollback, even while their transport is unavailable.
const unavailableMedia = (id: string) =>
  isPanaken() && managedGenerationCatalogCards().some((card) => card.id === id);

/**
 * Drop stored rows for models this code no longer defines. Embedding rows are
 * always ours (no upstream listing carries them), and under CheapVibeCode so is
 * every media row. Without this, a model retired from the cards above keeps
 * showing until the next sync deletes its row (up to the cron interval).
 */
const withoutRetiredCodeOwnedRows = (
  models: AiProviderModelListItem[],
): AiProviderModelListItem[] => {
  const embeddingIds = new Set(EMBEDDING_CATALOG_CARDS.map((card) => card.id));
  const mediaCards = managedGenerationCatalogCards();
  const mediaIds = new Set(mediaCards.map((card) => card.id));
  const mediaIsCodeOwned = MANAGED_PROVIDER_ID === 'cheapvibecode';

  return models.filter((model) => {
    const type = model.type || 'chat';
    if (type === 'embedding') return embeddingIds.has(model.id);
    if (mediaIsCodeOwned && type !== 'chat') return mediaIds.has(model.id);
    return true;
  });
};

/**
 * The generator cards are defined here, not by the upstream, so their parameter
 * schema and pricing in code are authoritative. Rows persisted by an earlier
 * sync would otherwise keep serving a stale schema (e.g. no start-frame upload)
 * or a missing price table until the next cron run.
 */
const withManagedGenerationCards = (
  models: AiProviderModelListItem[],
): AiProviderModelListItem[] => {
  const cards = new Map(managedGenerationCatalogCards().map((card) => [card.id, card]));
  if (cards.size === 0) return models;

  return models.map((model) => {
    const card = cards.get(model.id);
    if (!card) return model;

    return {
      ...model,
      ...(card.description ? { description: card.description } : {}),
      ...(card.parameters ? { parameters: card.parameters } : {}),
      ...(card.pricing ? { pricing: card.pricing } : {}),
    } as AiProviderModelListItem;
  });
};

/**
 * CheapVibeCode reasoning models expose thinking level as `reasoning_effort`.
 * Catalogs synced before that tagging lack `settings.reasoningEffort`, so Params
 * would hide the control until the next cron. Inject on the serve path when the
 * live gateway is CVC and the row already claims reasoning ability.
 */
const withCheapVibeCodeReasoningEffort = (
  models: AiProviderModelListItem[],
): AiProviderModelListItem[] => {
  if (isPanaken() || MANAGED_PROVIDER_ID !== 'cheapvibecode') return models;

  return models.map((model) => {
    if (model.type && model.type !== 'chat') return model;
    if (!model.abilities?.reasoning) return model;

    if (model.settings?.reasoningEffort) return model;

    return {
      ...model,
      settings: {
        ...model.settings,
        reasoningEffort: {
          default: 'medium',
          levels: ['low', 'medium', 'high'],
        },
      },
    };
  });
};

/**
 * CheapVibeCode publishes no per-model tool/vision flags, so every concrete
 * row arrives ability-less and agent mode plus image uploads strand on all of
 * them. Stamp tool calling and vision onto
 * every managed chat row at serve time to match what the gateway honors.
 * Gated on the live gateway: an OpenRouter-backed catalog keeps its truthful
 * per-model flags. Preserve the published reasoning controls on both gateways.
 */
export const withCheapVibeCodeChatAbilities = (
  models: AiProviderModelListItem[],
  managedProviderId: string = MANAGED_PROVIDER_ID,
): AiProviderModelListItem[] => {
  if (isPanaken() || managedProviderId !== 'cheapvibecode') return models;
  return models.map((model) => {
    if ((model.type || 'chat') !== 'chat' || isManagedAutoModelId(model.id)) return model;
    return { ...model, abilities: { ...model.abilities, functionCall: true, vision: true } };
  });
};

const toProviderCard = (card: OpenRouterCatalogModelInput): AiProviderModelListItem =>
  ({
    abilities: {},
    description: card.description,
    displayName: card.displayName,
    enabled: true,
    id: card.id,
    parameters: card.parameters,
    pricing: card.pricing,
    source: AiModelSourceEnum.Remote,
    type: normalizeAiModelType(card.type),
  }) as AiProviderModelListItem;

/**
 * Serve-path twin of {@link EMBEDDING_CATALOG_CARDS}: the exact card
 * `replaceCatalog` persists, so a stale catalog backfills byte-identical rows.
 */
const EMBEDDING_PROVIDER_CARDS: AiProviderModelListItem[] = EMBEDDING_CATALOG_CARDS.map((card) => ({
  abilities: {},
  contextWindowTokens: card.contextWindowTokens,
  description: card.description,
  displayName: card.displayName,
  enabled: true,
  id: card.id,
  pricing: card.pricing,
  releasedAt: card.releasedAt,
  source: AiModelSourceEnum.Remote,
  // These are embedding cards by construction; normalizeAiModelType widens to
  // `string | undefined` for unrecognised input.
  type: (normalizeAiModelType(card.type) ?? 'embedding') as AiProviderModelListItem['type'],
}));

/** Tombstoned by `replaceCatalog` when a snapshot stops listing the model. */
const isCatalogRemoved = (payload: unknown): boolean =>
  typeof (payload as { removedAt?: unknown } | null)?.removedAt === 'string';

// PostgreSQL row order changes on upsert. Rebuild the feed before grouping so
// late additions (e.g. Opus) stay with their developer on every read.
const orderCatalog = <T extends { id: string; payload: unknown }>(rows: T[]): T[] => {
  if (!isPanaken()) return rows;
  const metadata = (row: T) => row.payload as { catalogOrder?: number; company?: string } | null;
  const rank = (row: T) => metadata(row)?.catalogOrder ?? Infinity;
  return groupModelsByCompany(
    rows.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)),
    (row) => metadata(row)?.company,
  );
};

const catalogRow = (model: OpenRouterCatalogModelInput, now: Date): NewOpenrouterModelCatalog => {
  const {
    abilities,
    contextWindowTokens,
    description,
    displayName,
    enabled: _ignoredEnabled,
    id,
    pricing,
    releasedAt,
    settings,
    type,
    ...rest
  } = model;

  const normalizedDisplayName = displayName ? normalizeModelDisplayName(displayName) : null;

  return {
    abilities: abilities ?? {},
    contextWindowTokens: contextWindowTokens ?? null,
    description: description ?? null,
    displayName: normalizedDisplayName,
    // Only reaches the table on insert; the upsert below leaves `enabled`
    // alone so an existing row keeps whatever the admin set.
    enabled: !unavailableMedia(id),
    id,
    payload: {
      ...rest,
      abilities,
      contextWindowTokens,
      description,
      displayName: normalizedDisplayName,
      id,
      pricing,
      releasedAt,
      settings,
      type,
    },
    pricing: pricing ?? null,
    releasedAt: releasedAt ? releasedAt.slice(0, 10) : null,
    settings: settings ?? {},
    syncedAt: now,
    type: normalizeAiModelType(type) || 'chat',
  };
};

export class OpenRouterModelCatalogModel {
  private db: LobeChatDatabase;

  constructor(db: LobeChatDatabase) {
    this.db = db;
  }

  /**
   * Include disabled models so a request already in flight can still be priced.
   * Tombstoned rows (dropped by the vendor) are excluded: their pricing must
   * not resurrect a model the catalog no longer lists (QA M10).
   */
  listPricingRows = async () => {
    const rows = await this.db
      .select({
        contextWindowTokens: openrouterModelCatalog.contextWindowTokens,
        id: openrouterModelCatalog.id,
        maxOutput: sql<
          number | null
        >`NULLIF(${openrouterModelCatalog.payload}->>'maxOutput', '')::int`,
        payload: openrouterModelCatalog.payload,
        pricing: openrouterModelCatalog.pricing,
        type: openrouterModelCatalog.type,
      })
      .from(openrouterModelCatalog);
    return rows
      .filter((row) => !isCatalogRemoved(row.payload))
      .map(({ payload: _payload, ...row }) => row);
  };

  /**
   * Ids tombstoned by `replaceCatalog` (dropped by the vendor). Execution and
   * pricing gates consult this so a preserved `enabled=true` bundled model
   * cannot stay usable through catalog-miss fallbacks (QA M10 follow-up).
   */
  listRemovedCatalogIds = async (): Promise<string[]> => {
    const rows = await this.db
      .select({ id: openrouterModelCatalog.id, payload: openrouterModelCatalog.payload })
      .from(openrouterModelCatalog);
    return rows.filter((row) => isCatalogRemoved(row.payload)).map((row) => row.id);
  };

  getSyncStatus = async (): Promise<OpenRouterCatalogSyncStatus> => {
    const row = await this.db.query.openrouterModelSyncState.findFirst({
      where: eq(openrouterModelSyncState.id, SYNC_STATE_ID),
    });

    return {
      lastError: row?.lastError ?? null,
      lastStatus: row?.lastStatus ?? 'never',
      lastSyncedAt: row?.lastSyncedAt?.toISOString() ?? null,
      lastTriggeredBy: row?.lastTriggeredBy ?? null,
      modelCount: row?.modelCount ?? 0,
    };
  };

  listSyncRuns = async (limit = 20): Promise<OpenRouterCatalogSyncRun[]> => {
    const rows = await this.db
      .select()
      .from(openrouterModelSyncRuns)
      .orderBy(desc(openrouterModelSyncRuns.syncedAt))
      .limit(limit);

    return rows.map((row) => ({
      addedModelIds: row.addedModelIds ?? [],
      error: row.error ?? null,
      id: row.id,
      modelCount: row.modelCount,
      removedModelIds: row.removedModelIds ?? [],
      status: row.status,
      syncedAt: row.syncedAt.toISOString(),
      triggeredBy: row.triggeredBy ?? null,
    }));
  };

  count = async (): Promise<number> => {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(openrouterModelCatalog)
      .where(sql`${openrouterModelCatalog.payload}->>'removedAt' is null`);
    return row?.count ?? 0;
  };

  /**
   * Model ids and their upstream-published cost coefficient, for the platform
   * admin's model table.
   *
   * The sync stores the coefficient only as the pricing derived from it, so it
   * is recovered from the `textInput` rate when `tokensPerUsd` is given — the
   * same conversion `cvcMultiplierToPricing` applies, reversed. The figure shown
   * is therefore exactly the one being charged. `publishedBp` is `null` for
   * providers that do not publish a coefficient (OpenRouter prices in USD per
   * token), which callers signal by omitting `tokensPerUsd`.
   */
  listCoefficients = async (options?: {
    tokensPerUsd?: number;
  }): Promise<
    Array<{
      displayName: string | null;
      enabled: boolean;
      id: string;
      publishedBp: number | null;
    }>
  > => {
    const rows = await this.db
      .select({
        displayName: openrouterModelCatalog.displayName,
        enabled: openrouterModelCatalog.enabled,
        id: openrouterModelCatalog.id,
        payload: openrouterModelCatalog.payload,
        pricing: openrouterModelCatalog.pricing,
      })
      .from(openrouterModelCatalog)
      .orderBy(asc(openrouterModelCatalog.id));

    const coefficientOf = (row: (typeof rows)[number]): number => {
      const raw = (row.payload as { multiplier?: unknown } | null)?.multiplier;
      if (typeof raw === 'number') return raw;
      const tokensPerUsd = (row.pricing as Pricing | null)?.creditsPerUsd ?? options?.tokensPerUsd;
      if (!tokensPerUsd) return Number.NaN;
      const units = (row.pricing as { units?: Array<{ name?: string; rate?: unknown }> } | null)
        ?.units;
      const rate = Array.isArray(units)
        ? Number(units.find((unit) => unit?.name === 'textInput')?.rate)
        : Number.NaN;
      return (rate * tokensPerUsd) / 1_000_000;
    };

    // Include the same bundled cards the user can see before the first sync.
    const present = new Set(rows.map((row) => row.id));
    for (const card of [...EMBEDDING_CATALOG_CARDS, ...managedGenerationCatalogCards()]) {
      if (present.has(card.id)) continue;
      const row = catalogRow(card, new Date());
      rows.push({
        displayName: card.displayName ?? null,
        enabled: true,
        id: card.id,
        payload: row.payload ?? {},
        pricing: row.pricing ?? null,
      });
    }
    return orderCatalog(rows)
      .filter((row) => !isCatalogRemoved(row.payload))
      .filter((row) => row.id === MANAGED_EMBEDDING_MODEL || isCvcModelId(row.id))
      .map((row) => {
        const coefficient = coefficientOf(row);
        return {
          displayName: row.displayName ? normalizeModelDisplayName(row.displayName) : null,
          enabled: row.enabled && !unavailableMedia(row.id),
          id: row.id,
          publishedBp:
            Number.isFinite(coefficient) && coefficient > 0
              ? Math.round(coefficient * 10_000)
              : null,
        };
      });
  };

  /**
   * Turn catalog models on or off for the whole deployment — the platform
   * admin's control over what the site offers.
   */
  setModelsEnabled = async (ids: string[], enabled: boolean): Promise<number> => {
    if (ids.length === 0) return 0;

    const now = new Date();
    const unique = [...new Set(ids)].filter((id) => !enabled || !unavailableMedia(id));
    const cards = [...EMBEDDING_CATALOG_CARDS, ...managedGenerationCatalogCards()].filter((card) =>
      unique.includes(card.id),
    );
    return this.db.transaction(async (tx) => {
      if (cards.length) {
        await tx
          .insert(openrouterModelCatalog)
          .values(cards.map((card) => catalogRow(card, now)))
          .onConflictDoNothing();
      }
      let count = 0;
      for (let i = 0; i < unique.length; i += 200) {
        const updated = await tx
          .update(openrouterModelCatalog)
          .set({ enabled, updatedAt: now })
          .where(inArray(openrouterModelCatalog.id, unique.slice(i, i + 200)))
          .returning({ id: openrouterModelCatalog.id });
        count += updated.length;
      }
      return count;
    });
  };

  listAsProviderModels = async (
    loadEmptyCatalogFallback?: () => Promise<AiProviderModelListItem[]>,
  ): Promise<AiProviderModelListItem[]> => {
    const rows = await this.db.select().from(openrouterModelCatalog);

    const rowModels = orderCatalog(rows.filter((row) => !isCatalogRemoved(row.payload)))
      .filter((row) => row.id === MANAGED_EMBEDDING_MODEL || isCvcModelId(row.id))
      .map((row) => {
        // AICO-180: `payload` is the raw OpenRouter model JSON. Drop every
        // cost-bearing field before spreading it into a client-visible response —
        // the `pricing` rebuilt below is the only price a caller may see.
        const { pricing: _rawPricing, ...payload } = (row.payload ?? {}) as Record<string, unknown>;
        return {
          ...payload,
          abilities: (row.abilities ?? {}) as ModelAbilities,
          contextWindowTokens: row.contextWindowTokens ?? undefined,
          description: row.description ?? undefined,
          displayName: row.displayName ? normalizeModelDisplayName(row.displayName) : undefined,
          // The stored flag is authoritative: it is what the platform admin edits,
          // and the only thing deciding whether the site offers this model.
          // Per-user overrides still layer on top, from `ai_models`.
          enabled: row.enabled && !unavailableMedia(row.id),
          id: row.id,
          pricing: (row.pricing ?? undefined) as Pricing | undefined,
          releasedAt: row.releasedAt ?? undefined,
          settings: (row.settings ?? undefined) as AiProviderModelListItem['settings'],
          source: AiModelSourceEnum.Remote,
          type: normalizeAiModelType(row.type),
        } as AiProviderModelListItem;
      });
    // A stale snapshot can still contain Gemini or media after all
    // namespaced chat rows are gone. Preserve their existing enabled flags.
    const hasChat = rowModels.some((model) => (model.type ?? 'chat') === 'chat');
    const models =
      !hasChat && loadEmptyCatalogFallback
        ? ensureOpenRouterModels(
            rowModels,
            (await loadEmptyCatalogFallback()).filter(
              (model) => (model.type ?? 'chat') === 'chat' && isCvcModelId(model.id),
            ),
          )
        : rowModels;
    const mapped = withCheapVibeCodeChatAbilities(
      withCheapVibeCodeReasoningEffort(
        withManagedGenerationCards(withoutRetiredCodeOwnedRows(models)),
      ),
    );

    // Keep the embedding and generation cards available before the first sync.
    return ensureOpenRouterModels(mapped, [
      ...EMBEDDING_PROVIDER_CARDS,
      ...managedGenerationCatalogCards()
        .filter((card) => !unavailableMedia(card.id))
        .map(toProviderCard),
    ]);
  };

  /**
   * Reset to CVC generation models and the dedicated Gemini embedding row.
   *
   * Destructive: `enabled` is the platform admin's setting, so this discards
   * every choice they have made and returns the catalog to the curated
   * defaults. It is a deliberate "reset", never part of a sync.
   */
  reseedDefaultEnabledFlags = async (): Promise<number> => {
    const rows = await this.db
      .select({
        id: openrouterModelCatalog.id,
        releasedAt: openrouterModelCatalog.releasedAt,
        type: openrouterModelCatalog.type,
      })
      .from(openrouterModelCatalog);

    if (rows.length === 0) return 0;

    const defaultEnabled = computeDefaultEnabledOpenRouterModelIds(rows);
    for (const id of defaultEnabled) if (unavailableMedia(id)) defaultEnabled.delete(id);
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const enabledIds = [...defaultEnabled].filter((id) => rows.some((r) => r.id === id));
      const disabledIds = rows.map((r) => r.id).filter((id) => !defaultEnabled.has(id));

      if (enabledIds.length > 0) {
        await tx
          .update(openrouterModelCatalog)
          .set({ enabled: true, updatedAt: now })
          .where(inArray(openrouterModelCatalog.id, enabledIds));
      }
      if (disabledIds.length > 0) {
        const CHUNK = 200;
        for (let i = 0; i < disabledIds.length; i += CHUNK) {
          const chunk = disabledIds.slice(i, i + CHUNK);
          await tx
            .update(openrouterModelCatalog)
            .set({ enabled: false, updatedAt: now })
            .where(inArray(openrouterModelCatalog.id, chunk));
        }
      }
    });

    return defaultEnabled.size;
  };

  /**
   * Replace the catalog with a fresh OpenRouter snapshot.
   *
   * `enabled` is deliberately *not* refreshed for
   * rows that already exist — it is the platform admin's setting, and a sync
   * that recomputed it would silently revert their choices. New ids arrive
   * enabled, so a model added upstream reaches the site without an extra step.
   *
   * Rows missing from a snapshot are tombstoned (`payload.removedAt`) instead
   * of deleted, and filtered out of serving while tombstoned. Deleting them
   * made a model that merely vanished from one snapshot come back enabled on
   * the next, discarding the admin's disable decision (QA M10).
   */
  replaceCatalog = async (params: {
    models: OpenRouterCatalogModelInput[];
    triggeredBy: string;
  }): Promise<OpenRouterCatalogSyncStatus> => {
    const now = new Date();
    const models = ensureOpenRouterModels(
      params.models.filter((model) => (model.type ?? 'chat') === 'chat' && isCvcModelId(model.id)),
      [...EMBEDDING_CATALOG_CARDS, ...managedGenerationCatalogCards()],
    );
    const incomingIds = models.map((m) => m.id);

    const existing = await this.db
      .select({ id: openrouterModelCatalog.id })
      .from(openrouterModelCatalog);
    const existingIds = new Set(existing.map((r) => r.id));

    const addedModelIds = incomingIds.filter((id) => !existingIds.has(id));
    const removedModelIds = existing.filter((r) => !incomingIds.includes(r.id)).map((r) => r.id);

    const rows = models.map((model) => catalogRow(model, now));

    await this.db.transaction(async (tx) => {
      const tombstone = async (ids: string[]) => {
        if (ids.length === 0) return;
        await tx
          .update(openrouterModelCatalog)
          .set({
            payload: sql`jsonb_set(coalesce(${openrouterModelCatalog.payload}, '{}'::jsonb), '{removedAt}', to_jsonb(${now.toISOString()}::text))`,
            updatedAt: now,
          })
          .where(inArray(openrouterModelCatalog.id, ids));
      };
      if (incomingIds.length > 0) {
        // Tombstone stale rows, including synthetic entries from older
        // releases, so their `enabled` flag survives a temporary absence.
        const stale = removedModelIds;
        for (let i = 0; i < stale.length; i += 200) {
          await tombstone(stale.slice(i, i + 200));
        }

        // Upsert in chunks to stay under parameter limits
        const CHUNK = 100;
        for (let i = 0; i < rows.length; i += CHUNK) {
          const chunk = rows.slice(i, i + CHUNK);
          await tx
            .insert(openrouterModelCatalog)
            .values(chunk)
            .onConflictDoUpdate({
              set: {
                abilities: sql`excluded.abilities`,
                contextWindowTokens: sql`excluded.context_window_tokens`,
                description: sql`excluded.description`,
                displayName: sql`excluded.display_name`,
                payload: sql`excluded.payload`,
                pricing: sql`excluded.pricing`,
                releasedAt: sql`excluded.released_at`,
                settings: sql`excluded.settings`,
                syncedAt: sql`excluded.synced_at`,
                type: sql`excluded.type`,
                updatedAt: now,
              },
              target: openrouterModelCatalog.id,
            });
        }
      } else {
        await tombstone(existingIds.size ? [...existingIds] : []);
      }

      await tx
        .insert(openrouterModelSyncState)
        .values({
          id: SYNC_STATE_ID,
          lastError: null,
          lastStatus: 'success',
          lastSyncedAt: now,
          lastTriggeredBy: params.triggeredBy,
          modelCount: rows.length,
        })
        .onConflictDoUpdate({
          set: {
            lastError: null,
            lastStatus: 'success',
            lastSyncedAt: now,
            lastTriggeredBy: params.triggeredBy,
            modelCount: rows.length,
            updatedAt: now,
          },
          target: openrouterModelSyncState.id,
        });

      await tx.insert(openrouterModelSyncRuns).values({
        addedModelIds,
        error: null,
        modelCount: rows.length,
        removedModelIds,
        status: 'success',
        syncedAt: now,
        triggeredBy: params.triggeredBy,
      });
    });

    return this.getSyncStatus();
  };

  markSyncError = async (params: {
    error: string;
    triggeredBy: string;
  }): Promise<OpenRouterCatalogSyncStatus> => {
    const now = new Date();
    const current = await this.getSyncStatus();
    const errorText = params.error.slice(0, 2000);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(openrouterModelSyncState)
        .values({
          id: SYNC_STATE_ID,
          lastError: errorText,
          lastStatus: 'error',
          lastSyncedAt: current.lastSyncedAt ? new Date(current.lastSyncedAt) : null,
          lastTriggeredBy: params.triggeredBy,
          modelCount: current.modelCount,
        })
        .onConflictDoUpdate({
          set: {
            lastError: errorText,
            lastStatus: 'error',
            lastTriggeredBy: params.triggeredBy,
            updatedAt: now,
          },
          target: openrouterModelSyncState.id,
        });

      await tx.insert(openrouterModelSyncRuns).values({
        addedModelIds: [],
        error: errorText,
        modelCount: current.modelCount,
        removedModelIds: [],
        status: 'error',
        syncedAt: now,
        triggeredBy: params.triggeredBy,
      });
    });

    return this.getSyncStatus();
  };
}
