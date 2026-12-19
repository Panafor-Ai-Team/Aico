import {
  DEFAULT_AUTO_IMAGE_MODEL_ID,
  MANAGED_PROVIDER_ID,
  OPENROUTER_AUTO_MODEL_ID,
} from '@lobechat/business-const';
import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OrganizationModel } from '@/database/models/organization';
import { users } from '@/database/schemas';
import {
  memberBudgets,
  modelAccessRules,
  openrouterModelCatalog,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
} from '@/database/schemas/aicoOrganization';

import { parseAicoBillingContext } from './billingContext';
import { AicoManagedPolicy, AicoManagedPolicyError } from './managedPolicy';

describe('explicit billing context + managed policy', () => {
  it('rejects missing / invalid billing context', () => {
    expect(() => parseAicoBillingContext(undefined)).toThrow(/BILLING_CONTEXT/);
    expect(() => parseAicoBillingContext({ source: 'organization' })).toThrow(
      /BILLING_CONTEXT_ORG/,
    );
    expect(() => parseAicoBillingContext({ source: 'wallet' })).toThrow(/BILLING_CONTEXT_INVALID/);
  });

  it('accepts personal and organization shapes', () => {
    expect(parseAicoBillingContext({ source: 'personal' })).toEqual({ source: 'personal' });
    expect(parseAicoBillingContext({ source: 'organization', organizationId: 'org_1' })).toEqual({
      organizationId: 'org_1',
      source: 'organization',
    });
  });

  it('treats aico and every managed gateway id as managed', () => {
    expect(AicoManagedPolicy.isManagedProvider('aico')).toBe(true);
    expect(AicoManagedPolicy.isManagedProvider('openrouter')).toBe(true);
    expect(AicoManagedPolicy.isManagedProvider('cheapvibecode')).toBe(true);
    expect(AicoManagedPolicy.isManagedProvider('openai')).toBe(false);
  });

  it('maps every managed provider id onto the active gateway', () => {
    // Agent configs written before a cutover carry a literal gateway id, and a
    // browser bundle always resolves DEFAULT_PROVIDER to the default because
    // AICO_MANAGED_PROVIDER has no NEXT_PUBLIC_ twin. Without this mapping a
    // cutover would send those requests to the old gateway holding a key minted
    // on the new one.
    for (const stored of ['aico', 'openrouter', 'cheapvibecode']) {
      expect(AicoManagedPolicy.resolveRuntimeProvider(stored)).toBe(MANAGED_PROVIDER_ID);
    }
  });

  it('leaves BYOK provider ids untouched', () => {
    expect(AicoManagedPolicy.resolveRuntimeProvider('openai')).toBe('openai');
    expect(AicoManagedPolicy.resolveRuntimeProvider('anthropic')).toBe('anthropic');
  });

  it('AicoManagedPolicyError is fail-closed typed', () => {
    const err = new AicoManagedPolicyError('BILLING_CONTEXT_REQUIRED');
    expect(err.code).toBe('BILLING_CONTEXT_REQUIRED');
    expect(err.name).toBe('AicoManagedPolicyError');
  });

  it('OR-003: authorize requires modelId for managed providers', async () => {
    const policy = new AicoManagedPolicy({} as any, async () => null);
    await expect(
      policy.authorize({ billing: { source: 'personal' }, userId: 'u1' }),
    ).rejects.toMatchObject({ code: 'MODEL_ID_REQUIRED' });
    await expect(
      policy.authorize({ billing: { source: 'personal' }, modelId: '   ', userId: 'u1' }),
    ).rejects.toMatchObject({ code: 'MODEL_ID_REQUIRED' });
  });
});

describe('org wallet: Auto model is not gated by the team allow-list', () => {
  let db: LobeChatDatabase;
  let orgModel: OrganizationModel;
  const ownerId = 'auto-bypass-owner';

  const cleanup = async () => {
    await db.delete(memberBudgets);
    await db.delete(modelAccessRules);
    await db.delete(organizationTeamMembers);
    await db.delete(organizationTeams);
    await db.delete(organizationMembers);
    await db.delete(organizations);
    await db.delete(openrouterModelCatalog);
    await db.delete(users);
  };

  beforeEach(async () => {
    db = await getTestDB();
    orgModel = new OrganizationModel(db);
    await cleanup();
    await db.insert(users).values([{ email: 'owner@example.com', id: ownerId }]);
  });

  afterEach(cleanup);

  it('lets Auto through even when the team allow-list omits it, but still blocks other unlisted models', async () => {
    const org = await orgModel.createOrganization({ name: 'Bypass Org', ownerUserId: ownerId });
    const teams = await orgModel.listTeams(org.id);
    // Admin explicitly restricted the team to a non-Auto model.
    await orgModel.setTeamModelAccess({
      modelIds: ['openai/gpt-4o-mini'],
      orgId: org.id,
      teamId: teams[0].id,
    });

    const policy = new AicoManagedPolicy(db, async () => null);
    const billing = parseAicoBillingContext({ organizationId: org.id, source: 'organization' });

    // Auto clears the allow-list gate and fails later (no budget provisioned) —
    // never MODEL_NOT_ALLOWED, which is what a missing allow-list row used to throw.
    await expect(
      policy.authorize({ billing, modelId: OPENROUTER_AUTO_MODEL_ID, userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MEMBER_BUDGET_NOT_ALLOCATED' });

    // A model that genuinely isn't granted is still rejected.
    await expect(
      policy.authorize({ billing, modelId: 'openai/gpt-4o', userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MODEL_NOT_ALLOWED:openai/gpt-4o' });
  });

  it('lets the default image generator through when the team allow-list omits it', async () => {
    const org = await orgModel.createOrganization({ name: 'Image Org', ownerUserId: ownerId });
    const teams = await orgModel.listTeams(org.id);
    await orgModel.setTeamModelAccess({
      modelIds: ['openai/gpt-4o-mini'],
      orgId: org.id,
      teamId: teams[0].id,
    });

    const policy = new AicoManagedPolicy(db, async () => null);
    const billing = parseAicoBillingContext({ organizationId: org.id, source: 'organization' });

    // Clears the allow-list gate and fails later (no budget provisioned) rather
    // than MODEL_NOT_ALLOWED, which is what blocked org image generation.
    await expect(
      policy.authorize({ billing, modelId: DEFAULT_AUTO_IMAGE_MODEL_ID, userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MEMBER_BUDGET_NOT_ALLOCATED' });

    // Other image models still need an explicit grant.
    await expect(
      policy.authorize({ billing, modelId: 'some/other-image-model', userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MODEL_NOT_ALLOWED:some/other-image-model' });
  });

  it.each([DEFAULT_AUTO_IMAGE_MODEL_ID, 'kling-video-v3', 'gpt-4o-transcribe'])(
    'rejects unsupported media before grants or billing on Panaken (%s)',
    async (modelId) => {
      vi.stubEnv('AICO_PANAKEN', '1');
      try {
        const policy = new AicoManagedPolicy(db, async () => null);
        const billing = parseAicoBillingContext({ source: 'personal' });
        await expect(policy.authorize({ billing, modelId, userId: ownerId })).rejects.toMatchObject(
          { code: `MODEL_DISABLED:${modelId}` },
        );
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('reports a failed renewal as a renewal block, not a disabled budget', async () => {
    const org = await orgModel.createOrganization({ name: 'Renewal Org', ownerUserId: ownerId });
    const me = (await orgModel.listMembers(org.id)).find((m) => m.userId === ownerId)!;
    // What `failBatch` in the renewal scheduler leaves behind.
    await db.insert(memberBudgets).values({
      isActive: false,
      orgId: org.id,
      orgMemberId: me.id,
      periodAmountMicroUsd: 5_000_000,
      renewalStatus: 'renewal_failed',
    });

    const policy = new AicoManagedPolicy(db, async () => null);
    const billing = parseAicoBillingContext({ organizationId: org.id, source: 'organization' });

    await expect(
      policy.authorize({ billing, modelId: OPENROUTER_AUTO_MODEL_ID, userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MEMBER_BUDGET_RENEWAL_BLOCKED' });
  });

  it('lets embedding models through without a team grant, but honors the kill-switch', async () => {
    // Regression: memory search failed with MODEL_ID_REQUIRED because no
    // caller passed a model, and threading one would only move the failure to
    // MODEL_NOT_ALLOWED — embeddings are system-internal, not grantable chat
    // models, so they skip the team allow-list (catalog kill-switch applies).
    const org = await orgModel.createOrganization({ name: 'Embedding Org', ownerUserId: ownerId });
    const teams = await orgModel.listTeams(org.id);
    await orgModel.setTeamModelAccess({
      modelIds: ['openai/gpt-4o-mini'],
      orgId: org.id,
      teamId: teams[0].id,
    });
    await db.insert(openrouterModelCatalog).values({
      abilities: {},
      displayName: 'Text Embedding 3 Small',
      enabled: true,
      id: 'openai/text-embedding-3-small',
      payload: {},
      syncedAt: new Date(),
      type: 'embedding',
    });

    const policy = new AicoManagedPolicy(db, async () => null);
    const billing = parseAicoBillingContext({ organizationId: org.id, source: 'organization' });

    // Clears the allow-list gate and fails later (no budget provisioned) —
    // never MODEL_NOT_ALLOWED for an ungranted embedder.
    await expect(
      policy.authorize({ billing, modelId: 'openai/text-embedding-3-small', userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MEMBER_BUDGET_NOT_ALLOCATED' });

    // A platform-disabled embedder stays denied.
    await db
      .update(openrouterModelCatalog)
      .set({ enabled: false })
      .where(eq(openrouterModelCatalog.id, 'openai/text-embedding-3-small'));
    await expect(
      policy.authorize({ billing, modelId: 'openai/text-embedding-3-small', userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MODEL_DISABLED:openai/text-embedding-3-small' });

    // QA M10 follow-up: a tombstoned row (vendor dropped the model) stays
    // denied even though its preserved `enabled` flag is true again.
    await db
      .update(openrouterModelCatalog)
      .set({ enabled: true, payload: { removedAt: new Date().toISOString() } })
      .where(eq(openrouterModelCatalog.id, 'openai/text-embedding-3-small'));
    await expect(
      policy.authorize({ billing, modelId: 'openai/text-embedding-3-small', userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MODEL_DISABLED:openai/text-embedding-3-small' });
  });

  it('lets Auto through even when the team is locked to zero models', async () => {
    const org = await orgModel.createOrganization({ name: 'Locked Org', ownerUserId: ownerId });
    const teams = await orgModel.listTeams(org.id);
    await orgModel.setTeamModelAccess({ modelIds: [], orgId: org.id, teamId: teams[0].id });

    const policy = new AicoManagedPolicy(db, async () => null);
    const billing = parseAicoBillingContext({ organizationId: org.id, source: 'organization' });

    await expect(
      policy.authorize({ billing, modelId: OPENROUTER_AUTO_MODEL_ID, userId: ownerId }),
    ).rejects.toMatchObject({ code: 'MEMBER_BUDGET_NOT_ALLOCATED' });
  });
});
