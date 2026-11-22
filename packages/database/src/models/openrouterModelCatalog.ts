import {
  computeDefaultEnabledOpenRouterModelIds,
  ensureOpenRouterAutoModel,
  ensureOpenRouterModels,
  MANAGED_PROVIDER_ID,
  OPENROUTER_AUTO_DISPLAY_NAME,
  OPENROUTER_AUTO_MODEL_ID,
} from '@lobechat/business-const';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { AiProviderModelListItem, ModelAbilities, Pricing } from 'model-bank';
import { AiModelSourceEnum, normalizeAiModelType } from 'model-bank';
import {
  cheapVibeCodeGptImage2Parameters,
  cheapVibeCodeGptImage25Parameters,
  cheapVibeCodeGptImage25Pricing,
} from 'model-bank/imageParameters';
import {
  cheapVibeCodeKlingVideoV3Parameters,
  cheapVibeCodeKlingVideoV3Pricing,
  cheapVibeCodeMiniMaxVideoH3Parameters,
  cheapVibeCodeMiniMaxVideoH3Pricing,
} from 'model-bank/videoParameters';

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

const AUTO_CATALOG_CARD: OpenRouterCatalogModelInput = {
  // The router itself never appears in an upstream listing, so no sync ever
  // persists abilities for it — yet it resolves tool requests to tool-capable
  // models and image requests to vision-capable models at runtime
  // (`resolveAutoModel` keeps dedicated tool and vision slots). Without
  // `functionCall` the chat mode switcher disables the agent option for the
  // product default model ("current model does not support tool calling"),
  // and without `vision` image uploads are rejected the same way.
  abilities: { functionCall: true, vision: true },
  contextWindowTokens: 2_000_000,
  description:
    'Routes each request to the best available model based on context length, topic, and complexity.',
  displayName: OPENROUTER_AUTO_DISPLAY_NAME,
  id: OPENROUTER_AUTO_MODEL_ID,
  // Auto lists `reasoning_effort` in its supported parameters and forwards it to
  // the model it picks, so the thinking-level control must not be hidden here.
  settings: { extendParams: ['reasoningEffort'] },
  type: 'chat',
};

/**
 * OpenRouter serves embeddings through a dedicated `/embeddings` endpoint, not
 * through the general `/models` chat-completions listing this catalog syncs from
 * — so embedding models never appear in a live sync snapshot on their own. Inject
 * the ones the product relies on (system-agent memory embedding default) so they
 * exist in the catalog as ordinary rows, enabled like any other new id.
 */
const EMBEDDING_CATALOG_CARDS: OpenRouterCatalogModelInput[] = [
  {
    // Must match `DEFAULT_EMBEDDING_MODEL`. Rate is OpenRouter's listed text input
    // price; embeddings are paid by the platform key, not metered to wallets.
    contextWindowTokens: 8192,
    description: 'Google Gemini embedding model for memory search and knowledge-base retrieval.',
    displayName: 'Gemini Embedding 2',
    id: 'google/gemini-embedding-2',
    pricing: {
      units: [{ name: 'textInput', rate: 0.2, strategy: 'fixed', unit: 'millionTokens' }],
    },
    type: 'embedding',
  },
];

/**
 * CheapVibeCode's media models. Its `/v1/models` lists only text-output models, so
 * image, video and transcription models never arrive through a sync. This list is
 * kept by hand against the "Media" section of CVC's portal docs (2026-10-28) —
 * update it when CVC adds or retires a media model.
 * Injected only while CheapVibeCode is the live gateway, so an OpenRouter
 * catalog never offers ids its upstream would reject.
 */
const CHEAPVIBECODE_GENERATION_CATALOG_CARDS: OpenRouterCatalogModelInput[] = [
  {
    displayName: 'GPT Image 2',
    id: 'gpt-image-2',
    parameters: cheapVibeCodeGptImage2Parameters,
    // CVC's own announcement prices 2.5 Sunburst/Flare the same as GPT Image 2,
    // so GPT Image 2 shares their quality-tiered token fee.
    pricing: cheapVibeCodeGptImage25Pricing,
    type: 'image',
  },
  {
    description:
      'GPT Image 2.5 Sunburst — image generation and editing with quality tiers and sizes through 4K.',
    displayName: 'GPT Image 2.5 Sunburst',
    id: 'gpt-image-2.5-sunburst',
    parameters: cheapVibeCodeGptImage25Parameters,
    pricing: cheapVibeCodeGptImage25Pricing,
    type: 'image',
  },
  {
    description:
      'GPT Image 2.5 Flare — image generation and editing with quality tiers and sizes through 4K.',
    displayName: 'GPT Image 2.5 Flare',
    id: 'gpt-image-2.5-flare',
    parameters: cheapVibeCodeGptImage25Parameters,
    pricing: cheapVibeCodeGptImage25Pricing,
    type: 'image',
  },
  {
    description:
      'Kling Video V3 — 3–15 sec video at 720p, 1080p or 4K from text, a first frame, or first and last frames, with optional audio.',
    displayName: 'Kling Video V3',
    id: 'kling-video-v3',
    parameters: cheapVibeCodeKlingVideoV3Parameters,
    pricing: cheapVibeCodeKlingVideoV3Pricing,
    type: 'video',
  },
  {
    description:
      'MiniMax Video H3 — 4–15 sec video with audio at 768p or 2K, from first/last frames or up to 4 reference images.',
    displayName: 'MiniMax Video H3',
    id: 'minimax-video-h3',
    parameters: cheapVibeCodeMiniMaxVideoH3Parameters,
    pricing: cheapVibeCodeMiniMaxVideoH3Pricing,
    type: 'video',
  },
  {
    // `/v1/audio/transcriptions`: WAV only, up to 25 MiB, no `prompt`. Charged by
    // verified audio duration at coefficient ×1; CVC publishes no per-second rate,
    // so no price is shown rather than a guessed one.
    description: 'GPT-4o Transcribe — speech to text from WAV audio up to 25 MiB.',
    displayName: 'GPT-4o Transcribe',
    id: 'gpt-4o-transcribe',
    type: 'asr',
  },
];

const managedGenerationCatalogCards = (): OpenRouterCatalogModelInput[] =>
  MANAGED_PROVIDER_ID === 'cheapvibecode' ? CHEAPVIBECODE_GENERATION_CATALOG_CARDS : [];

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
 * Catalogs synced before that tagging lack `settings.extendParams`, so Params
 * would hide the control until the next cron. Inject on the serve path when the
 * live gateway is CVC and the row already claims reasoning ability.
 */
const withCheapVibeCodeReasoningEffort = (
  models: AiProviderModelListItem[],
): AiProviderModelListItem[] => {
  if (MANAGED_PROVIDER_ID !== 'cheapvibecode') return models;

  return models.map((model) => {
    if (model.type && model.type !== 'chat') return model;
    if (!model.abilities?.reasoning) return model;

    const extendParams = model.settings?.extendParams ?? [];
    if (extendParams.includes('reasoningEffort')) return model;

    return {
      ...model,
      settings: {
        ...model.settings,
        extendParams: [...extendParams, 'reasoningEffort'],
      },
    };
  });
};

/**
 * Stamp router capabilities onto the served Auto card. Rows written before
 * `AUTO_CATALOG_CARD` published them still read as `abilities: {}` and
 * `settings: {}`, and an upstream snapshot may contribute its own ability-less
 * Auto row — all of them must serve as tool-capable, vision-capable and
 * thinking-level-capable without waiting for the next cron sync, because agent
 * mode (and every other `functionCall` gate) and image uploads (gated on
 * `vision`) key off served abilities, and the composer hides the thinking-level
 * control unless the model advertises `reasoningEffort`.
 */
const withAutoRouterCapabilities = (models: AiProviderModelListItem[]): AiProviderModelListItem[] =>
  models.map((model) => {
    if (model.id !== OPENROUTER_AUTO_MODEL_ID) return model;

    const extendParams = model.settings?.extendParams ?? [];

    return {
      ...model,
      abilities: { ...model.abilities, functionCall: true, vision: true },
      settings: extendParams.includes('reasoningEffort')
        ? model.settings
        : { ...model.settings, extendParams: [...extendParams, 'reasoningEffort'] },
    };
  });

/**
 * CheapVibeCode publishes no per-model tool/vision flags, so every concrete
 * row arrives ability-less and agent mode plus image uploads strand on all of
 * them (only the hand-stamped Auto works). Stamp tool calling and vision onto
 * every managed chat row at serve time to match what the gateway honors.
 * Gated on the live gateway: an OpenRouter-backed catalog keeps its truthful
 * per-model flags. `reasoning` deliberately stays upstream-truthful (it drives
 * controls and Auto routing, not just gating).
 */
export const withCheapVibeCodeChatAbilities = (
  models: AiProviderModelListItem[],
  managedProviderId: string = MANAGED_PROVIDER_ID,
): AiProviderModelListItem[] => {
  if (managedProviderId !== 'cheapvibecode') return models;
  return models.map((model) => {
    if ((model.type || 'chat') !== 'chat' || model.id === OPENROUTER_AUTO_MODEL_ID) return model;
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

export class OpenRouterModelCatalogModel {
  private db: LobeChatDatabase;

  constructor(db: LobeChatDatabase) {
    this.db = db;
  }

  /**
   * Pricing inputs for every catalog row, enabled or not: a disabled model may
   * still be reached through Auto, and it must be priced when it is.
   */
  listPricingRows = async () =>
    this.db
      .select({
        contextWindowTokens: openrouterModelCatalog.contextWindowTokens,
        id: openrouterModelCatalog.id,
        maxOutput: sql<
          number | null
        >`NULLIF(${openrouterModelCatalog.payload}->>'maxOutput', '')::int`,
        pricing: openrouterModelCatalog.pricing,
        type: openrouterModelCatalog.type,
      })
      .from(openrouterModelCatalog);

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
      .from(openrouterModelCatalog);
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

    const tokensPerUsd = options?.tokensPerUsd;

    const coefficientOf = (row: (typeof rows)[number]): number => {
      const raw = (row.payload as { multiplier?: unknown } | null)?.multiplier;
      if (typeof raw === 'number') return raw;
      if (!tokensPerUsd) return Number.NaN;
      const units = (row.pricing as { units?: Array<{ name?: string; rate?: unknown }> } | null)
        ?.units;
      const rate = Array.isArray(units)
        ? Number(units.find((unit) => unit?.name === 'textInput')?.rate)
        : Number.NaN;
      return (rate * tokensPerUsd) / 1_000_000;
    };

    return rows.map((row) => {
      const coefficient = coefficientOf(row);
      return {
        displayName: row.displayName ?? null,
        enabled: row.enabled,
        id: row.id,
        publishedBp:
          Number.isFinite(coefficient) && coefficient > 0 ? Math.round(coefficient * 10_000) : null,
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
    const CHUNK = 200;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      await this.db
        .update(openrouterModelCatalog)
        .set({ enabled, updatedAt: now })
        .where(inArray(openrouterModelCatalog.id, chunk));
    }

    return ids.length;
  };

  listAsProviderModels = async (): Promise<AiProviderModelListItem[]> => {
    const rows = await this.db.select().from(openrouterModelCatalog);

    const rowModels = rows.map((row) => {
      // AICO-180: `payload` is the raw OpenRouter model JSON. Drop every
      // cost-bearing field before spreading it into a client-visible response —
      // the `pricing` rebuilt below is the only price a caller may see.
      const { pricing: _rawPricing, ...payload } = (row.payload ?? {}) as Record<string, unknown>;
      const isAuto = row.id === OPENROUTER_AUTO_MODEL_ID;
      return {
        ...payload,
        abilities: (row.abilities ?? {}) as ModelAbilities,
        contextWindowTokens: row.contextWindowTokens ?? undefined,
        description: row.description ?? undefined,
        displayName: isAuto ? OPENROUTER_AUTO_DISPLAY_NAME : (row.displayName ?? undefined),
        // The stored flag is authoritative: it is what the platform admin edits,
        // and the only thing deciding whether the site offers this model.
        // Per-user overrides still layer on top, from `ai_models`.
        enabled: row.enabled,
        id: row.id,
        pricing: (row.pricing ?? undefined) as Pricing | undefined,
        releasedAt: row.releasedAt ?? undefined,
        settings: (row.settings ?? undefined) as AiProviderModelListItem['settings'],
        source: AiModelSourceEnum.Remote,
        type: normalizeAiModelType(row.type),
      } as AiProviderModelListItem;
    });
    const mapped = withAutoRouterCapabilities(
      withCheapVibeCodeChatAbilities(
        withCheapVibeCodeReasoningEffort(
          withManagedGenerationCards(withoutRetiredCodeOwnedRows(rowModels)),
        ),
      ),
    );

    if (mapped.some((m) => m.id === OPENROUTER_AUTO_MODEL_ID)) {
      // Serve path must be self-healing: a catalog synced before the embedding
      // injection (or never re-synced) has no embedding rows, which leaves the
      // memory-embedding default disabled. Backfill the same cards
      // `replaceCatalog` injects at sync time.
      return ensureOpenRouterModels(mapped, [
        ...EMBEDDING_PROVIDER_CARDS,
        ...managedGenerationCatalogCards().map(toProviderCard),
      ]);
    }

    return [
      {
        // `withAutoRouterCapabilities` above only covers rows; the injected card
        // carries the same abilities and settings explicitly so the literal is
        // never a lie.
        abilities: { functionCall: true, vision: true },
        contextWindowTokens: AUTO_CATALOG_CARD.contextWindowTokens,
        description: AUTO_CATALOG_CARD.description,
        displayName: OPENROUTER_AUTO_DISPLAY_NAME,
        enabled: true,
        id: OPENROUTER_AUTO_MODEL_ID,
        settings: AUTO_CATALOG_CARD.settings,
        source: AiModelSourceEnum.Remote,
        type: 'chat',
      } as AiProviderModelListItem,
      ...ensureOpenRouterModels(mapped, [
        ...EMBEDDING_PROVIDER_CARDS,
        ...managedGenerationCatalogCards().map(toProviderCard),
      ]),
    ];
  };

  /**
   * Recompute and persist `enabled` flags from the current catalog rows
   * (latest 4 chat models per openai / anthropic / google, pinned chat ids,
   * plus all image/video/embedding models).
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
   * Always keeps product Auto. `enabled` is deliberately *not* refreshed for
   * rows that already exist — it is the platform admin's setting, and a sync
   * that recomputed it would silently revert their choices. New ids arrive
   * enabled, so a model added upstream reaches the site without an extra step.
   */
  replaceCatalog = async (params: {
    models: OpenRouterCatalogModelInput[];
    triggeredBy: string;
  }): Promise<OpenRouterCatalogSyncStatus> => {
    const now = new Date();
    const models = ensureOpenRouterModels(
      ensureOpenRouterAutoModel(params.models, AUTO_CATALOG_CARD),
      [...EMBEDDING_CATALOG_CARDS, ...managedGenerationCatalogCards()],
    );
    const incomingIds = models.map((m) => m.id);

    const existing = await this.db
      .select({ id: openrouterModelCatalog.id })
      .from(openrouterModelCatalog);
    const existingIds = new Set(existing.map((r) => r.id));

    const addedModelIds = incomingIds.filter(
      (id) => !existingIds.has(id) && id !== OPENROUTER_AUTO_MODEL_ID,
    );
    const removedModelIds = existing
      .filter((r) => !incomingIds.includes(r.id) && r.id !== OPENROUTER_AUTO_MODEL_ID)
      .map((r) => r.id);

    const rows: NewOpenrouterModelCatalog[] = models.map((model) => {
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

      const resolvedDisplayName =
        id === OPENROUTER_AUTO_MODEL_ID ? OPENROUTER_AUTO_DISPLAY_NAME : (displayName ?? null);

      return {
        abilities: abilities ?? {},
        contextWindowTokens: contextWindowTokens ?? null,
        description: description ?? null,
        displayName: resolvedDisplayName,
        // Only reaches the table on insert; the upsert below leaves `enabled`
        // alone so an existing row keeps whatever the admin set.
        enabled: true,
        id,
        payload: {
          ...rest,
          abilities,
          contextWindowTokens,
          description,
          displayName: resolvedDisplayName,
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
    });

    await this.db.transaction(async (tx) => {
      if (incomingIds.length > 0) {
        // Delete rows that disappeared from OpenRouter (never drop Auto)
        const stale = removedModelIds;
        if (stale.length > 0) {
          await tx.delete(openrouterModelCatalog).where(inArray(openrouterModelCatalog.id, stale));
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
        await tx.delete(openrouterModelCatalog);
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
