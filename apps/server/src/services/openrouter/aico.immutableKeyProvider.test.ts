/**
 * Phase 2 — the managed-provider paths that only exist because CheapVibeCode's
 * keys are immutable, non-resetting and unrevokable.
 *
 * Protect against unrecoverable key creation, duplicate carry-over and
 * re-metering usage that has already been settled.
 */
// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AicoBillingModel } from '@/database/models/aicoBilling';
import { OrganizationModel } from '@/database/models/organization';
import { aicoSecurityAlertState, users } from '@/database/schemas';
import {
  aicoKeyOutbox,
  aicoRenewalBatches,
  memberBudgets,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
  userWallets,
  walletTransactions,
} from '@/database/schemas/aicoOrganization';
import { aicoEnv } from '@/envs/aico';
import { processDueRenewals, processKeyOutbox } from '@/server/services/aico/renewalScheduler';
import {
  CheapVibeCodeAmbiguousEditError,
  type ManagedProviderClient,
} from '@/server/services/managedProvider';
import { CheapVibeCodeApiError } from '@/server/services/managedProvider/cheapvibecode';
import { AicoOpenRouterKeyService } from '@/server/services/openrouter/keyService';

// Hoist the test vault configuration with KeyVaultsGateKeeper.
vi.hoisted(() => {
  process.env.KEY_VAULTS_SECRET ||= 'LA7n9k3JdEcbSgml2sxfw+4TV1AzaaFU5+R176aQz4s=';
});

vi.mock('@/envs/aico', async (importOriginal) => {
  const actual = await importOriginal<{ aicoEnv: Record<string, unknown> }>();
  return { ...actual, aicoEnv: { ...actual.aicoEnv } };
});

const usd = (n: number) => Math.round(n * 1_000_000);

/**
 * A CheapVibeCode-shaped provider: one lifetime counter per key, no reset, no
 * update, no delete, and state readable only by authenticating as the key.
 */
class ImmutableProvider implements ManagedProviderClient {
  readonly capabilities = {
    nativePeriodicLimits: false,
    readKeyBySecret: true,
    revoke: false,
    updateLimit: false,
  };

  readonly providerId = 'cheapvibecode' as const;

  /** hash → mint-time limit in USD and spend against it. */
  keys = new Map<string, { limitUsd: number; name: string; usedUsd: number }>();
  /** Secrets handed to `getKey`, to prove the ciphertext is actually decrypted. */
  seenApiKeys: (string | undefined)[] = [];
  readFails = false;
  createFails = false;

  private seq = 0;

  createKey: ManagedProviderClient['createKey'] = async (params) => {
    if (this.createFails) throw new Error('CheapVibeCode API 409: Conflict');
    const hash = `cvc_${++this.seq}`;
    this.keys.set(hash, { limitUsd: params.limitUsd, name: params.name, usedUsd: 0 });
    return {
      disabled: false,
      hash,
      key: `sk-cvc-fake-${hash}`,
      limit: params.limitUsd,
      limitRemaining: params.limitUsd,
      name: params.name,
      usage: 0,
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    };
  };

  getKey: ManagedProviderClient['getKey'] = async (credential) => {
    this.seenApiKeys.push(credential.apiKey);
    if (this.readFails) throw new Error('CheapVibeCode API 429');
    return this.state(credential.hash, credential.limitUsd);
  };

  /** A key's state as the gateway holds it, bypassing what `getKey` refuses. */
  protected state(hash: string, limitUsd?: number) {
    const row = this.keys.get(hash);
    if (!row) throw new Error(`unknown key ${hash}`);
    return {
      disabled: false,
      hash,
      // The real provider reports only what is left; `limit` comes from the
      // caller's own record of the mint, which is the whole point of the column.
      limit: limitUsd ?? null,
      limitRemaining: Math.max(0, row.limitUsd - row.usedUsd),
      name: row.name,
      usage: 0,
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    };
  }

  getAccountBalanceUsd: ManagedProviderClient['getAccountBalanceUsd'] = async () => 1000;

  /** Simulate upstream spend against a key, in USD. */
  spend(hash: string, amountUsd: number) {
    const row = this.keys.get(hash);
    if (!row) throw new Error(`unknown key ${hash}`);
    row.usedUsd += amountUsd;
  }
}

/**
 * CheapVibeCode since its 2026-09 reseller API: limits still fixed at mint, but
 * a key can be frozen and deleted — addressed by its secret, never its id.
 */
class RevocableImmutableProvider extends ImmutableProvider {
  override readonly capabilities = {
    nativePeriodicLimits: false,
    readKeyBySecret: true,
    revoke: true,
    updateLimit: false,
  };

  frozen = new Set<string>();

  /** As on the live API: a frozen key cannot read its own balance. */
  override getKey: ManagedProviderClient['getKey'] = async (credential) => {
    if (this.frozen.has(credential.hash)) {
      throw new CheapVibeCodeApiError(401, 'Unauthorized', null);
    }
    this.seenApiKeys.push(credential.apiKey);
    if (this.readFails) throw new Error('CheapVibeCode API 429');
    return this.state(credential.hash, credential.limitUsd);
  };

  private hashOf = (apiKey: string | undefined) => {
    const hash = apiKey?.replace('sk-cvc-fake-', '');
    if (!hash || !this.keys.has(hash)) throw new Error('CheapVibeCode API 404: Not Found');
    return hash;
  };

  deleteKey: NonNullable<ManagedProviderClient['deleteKey']> = async (credential) => {
    this.keys.delete(this.hashOf(credential.apiKey));
  };

  /** When set, every key edit fails with this error (a gateway refusing it). */
  editRejects: Error | null = null;

  /** With `editRejects`: how many edits still land before the refusals start. */
  editsAllowed = 0;

  updateKey: NonNullable<ManagedProviderClient['updateKey']> = async (params) => {
    if (this.editRejects) {
      if (this.editsAllowed > 0) this.editsAllowed -= 1;
      else throw this.editRejects;
    }
    const hash = this.hashOf(params.apiKey);
    if (params.disabled) this.frozen.add(hash);
    else this.frozen.delete(hash);
    // Every edit but delete answers with the key's meta, frozen or not.
    return {
      ...this.state(hash, this.keys.get(hash)!.limitUsd),
      disabled: Boolean(params.disabled),
    };
  };
}

/**
 * CVC with `POST /v1/keys/edit` resizing: the limit moves on the same key and
 * its counter carries on. `resizeMode` stands in for CVC timing out mid-raise
 * (`ambiguous`, which still applies the edit) or refusing it.
 */
class ResizableProvider extends RevocableImmutableProvider {
  resizeMode: 'ambiguous' | 'ok' | 'refuse' = 'ok';
  resizes: { active: boolean; limitUsd: number }[] = [];

  resizeKey: NonNullable<ManagedProviderClient['resizeKey']> = async (params) => {
    const hash = params.apiKey.replace('sk-cvc-fake-', '');
    const row = this.keys.get(hash);
    if (!row) throw new Error('CheapVibeCode API 404: Not Found');
    if (this.resizeMode === 'refuse') throw new Error('CheapVibeCode API 400: Bad Request');
    this.resizes.push({ active: params.active, limitUsd: params.limitUsd });
    if (params.active) this.frozen.delete(hash);
    else this.frozen.add(hash);
    row.limitUsd = Math.max(params.limitUsd, row.usedUsd);
    if (this.resizeMode === 'ambiguous') throw new CheapVibeCodeAmbiguousEditError(502);
    return { ...this.state(hash, row.limitUsd), limit: row.limitUsd };
  };

  override updateKey: NonNullable<ManagedProviderClient['updateKey']> = async (params) => {
    const hash = params.apiKey!.replace('sk-cvc-fake-', '');
    const row = this.keys.get(hash);
    if (!row) throw new Error('CheapVibeCode API 404: Not Found');
    if (params.disabled) this.frozen.add(hash);
    else this.frozen.delete(hash);
    return {
      ...this.state(hash, row.limitUsd),
      disabled: Boolean(params.disabled),
      limit: row.limitUsd,
    };
  };
}

const resizeFlag = aicoEnv as { AICO_CVC_RESIZE_IN_PLACE: boolean };

let db: LobeChatDatabase;
const userId = 'imm-user';
const memberUserId = 'imm-member';

const cleanup = async () => {
  await db.delete(aicoKeyOutbox);
  await db.delete(aicoRenewalBatches);
  await db.delete(walletTransactions);
  await db.delete(memberBudgets);
  await db.delete(organizationTeamMembers);
  await db.delete(organizationTeams);
  await db.delete(organizationMembers);
  await db.delete(organizations);
  await db.delete(userWallets);
  await db.delete(users);
};

beforeEach(async () => {
  db = await getTestDB();
  await cleanup();
  await db.insert(users).values([
    { id: userId, username: 'imm-user' },
    { id: memberUserId, username: 'imm-member' },
  ]);
});

afterEach(cleanup);

const readWallet = async () =>
  db.query.userWallets.findFirst({ where: eq(userWallets.userId, userId) });

const creditUser = async (amountUsd: number) => {
  const billing = new AicoBillingModel(db);
  await billing.manualCreditUser({
    amountMicroUsd: usd(amountUsd),
    amountToman: amountUsd * 50_000,
    createdByUserId: userId,
    fxRateTomanPerUsd: 50_000,
    userId,
  });
};

describe('immutable-limit provider — personal wallet', () => {
  it('records what the key was minted with, because spend is only knowable as limit − remaining', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);

    const result = await keys.ensureUserKey(userId);
    expect(result.created).toBe(true);

    const wallet = await readWallet();
    expect(wallet?.managedKeyLimitMicroUsd).toBe(Number(wallet?.rawCapacityMicroUsd));
    expect(wallet?.rawUsageBeforeKeyMicroUsd).toBe(0);
    expect(provider.keys.size).toBe(1);
  });

  it('keeps the key while its own headroom still covers the wallet', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);

    const again = await keys.ensureUserKey(userId);

    expect(again).toEqual({ created: false, keyId: first.keyId });
    // Minting a second spendable key that can never be revoked, for a wallet
    // that could already spend everything it had, would be pure leakage.
    expect(provider.keys.size).toBe(1);
  });

  it('reads key state by authenticating as the key, not by id', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);

    await keys.getUserRemaining(userId);

    expect(provider.seenApiKeys.at(-1)).toBe(`sk-cvc-fake-${first.keyId}`);
  });

  it('a top-up mints a replacement sized to the unspent capacity and carries spend forward', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    const firstCapacity = Number((await readWallet())?.rawCapacityMicroUsd);

    provider.spend(first.keyId!, 4);
    await creditUser(10);
    const second = await keys.ensureUserKey(userId);

    expect(second.created).toBe(true);
    expect(second.keyId).not.toBe(first.keyId);

    const wallet = await readWallet();
    const totalCapacity = Number(wallet?.rawCapacityMicroUsd);
    expect(wallet?.rawUsageBeforeKeyMicroUsd).toBe(usd(4));
    expect(wallet?.managedKeyLimitMicroUsd).toBe(totalCapacity - usd(4));
    // The retired key's own allowance is exactly what was left on it.
    expect(provider.keys.get(first.keyId!)!.limitUsd).toBe(firstCapacity / 1_000_000);
  });

  it('counts spend on retired keys — the wallet must not re-grant what it already sold', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);
    const second = await keys.ensureUserKey(userId);
    provider.spend(second.keyId!, 1);

    const remaining = await keys.getUserRemaining(userId);

    expect(remaining.usageKnown).toBe(true);
    // $5 of raw spend across two keys, billed at the 1.25x the top-ups bought at.
    expect(remaining.usageMicroUsd).toBe(usd(6.25));
    expect(remaining.remainingMicroUsd).toBe(usd(20) - usd(6.25));
  });

  it('never rotates on an unreadable key — an unrevokable key minted on a guess cannot be taken back', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);

    await creditUser(10);
    provider.readFails = true;
    const again = await keys.ensureUserKey(userId);

    // Not rotated, and reported (N7): the wallet is funded behind an unread key.
    expect(again).toEqual({ created: false, keyId: first.keyId, unverified: true });
    expect(provider.keys.size).toBe(1);
  });

  it('reports usage as unknown rather than zero when the mint-time limit was never recorded', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 3);

    // A key from before migration 0153: the id is live, the limit is not known.
    await db
      .update(userWallets)
      .set({ managedKeyLimitMicroUsd: null })
      .where(eq(userWallets.userId, userId));

    const remaining = await keys.getUserRemaining(userId);

    expect(remaining.usageKnown).toBe(false);
    expect(remaining.remainingMicroUsd).toBe(usd(10));
  });
});

describe('immutable-limit provider — retired keys', () => {
  it('files an unrevokable key in the outbox, where it waits instead of failing', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);
    await keys.ensureUserKey(userId);

    const rows = await db.query.aicoKeyOutbox.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe('revoke_managed_key');
    expect(rows[0].openrouterKeyId).toBe(first.keyId);

    const run = await processKeyOutbox(db, { keyService: keys });
    expect(run).toMatchObject({ deferred: 1, failed: 0, succeeded: 0 });

    // Still pending, still owed, and no retries burned towards an alert.
    const [after] = await db.select().from(aicoKeyOutbox);
    expect(after.status).toBe('pending');
    expect(after.attempts).toBe(0);
    expect(after.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('revocable fixed-limit provider (CVC reseller API)', () => {
  it('a top-up deletes the retired key by its secret instead of abandoning it', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);

    const second = await keys.ensureUserKey(userId);

    expect(second.created).toBe(true);
    // The account holds one key per wallet, so the key-count limit stops growing.
    expect([...provider.keys.keys()]).toEqual([second.keyId]);
    expect(await db.query.aicoKeyOutbox.findMany()).toHaveLength(0);
    // Spend carried forward exactly as before; only the retirement changed.
    const wallet = await readWallet();
    expect(wallet?.openrouterKeyId).toBe(second.keyId);
    expect(wallet?.rawUsageBeforeKeyMicroUsd).toBe(usd(4));
  });

  it('keeps the old key working when its replacement cannot be minted', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);
    provider.createFails = true;

    await expect(keys.ensureUserKey(userId)).rejects.toThrow(/409/);

    // Deleting first would have left the wallet pointing at a dead key.
    expect(provider.keys.has(first.keyId!)).toBe(true);
    expect((await readWallet())?.openrouterKeyId).toBe(first.keyId);
  });

  it('unfreezes a funded wallet key frozen while it was disabled', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);

    await keys.disableUserKey(userId);
    expect(provider.frozen.has(first.keyId!)).toBe(true);

    await keys.ensureUserKey(userId);
    expect(provider.frozen.has(first.keyId!)).toBe(false);
  });

  it('ends an id-only revoke job as unsupported: CVC deletes by secret', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await db.insert(aicoKeyOutbox).values({
      action: 'revoke_managed_key',
      nextAttemptAt: new Date(Date.now() - 1000),
      openrouterKeyId: 'cvc_legacy',
      payload: { providerId: 'cheapvibecode', reason: 'PROVIDER_HAS_NO_REVOKE' },
      status: 'pending',
    });

    const run = await processKeyOutbox(db, { keyService: keys });

    expect(run).toMatchObject({ deferred: 0, failed: 0, succeeded: 0 });
    const [after] = await db.select().from(aicoKeyOutbox);
    expect(after.status).toBe('unsupported');
  });
});

describe('resize in place (AICO_CVC_RESIZE_IN_PLACE) — personal wallet', () => {
  beforeEach(() => {
    resizeFlag.AICO_CVC_RESIZE_IN_PLACE = true;
  });
  afterEach(() => {
    resizeFlag.AICO_CVC_RESIZE_IN_PLACE = false;
  });

  it('a top-up raises the same key instead of minting a replacement', async () => {
    const provider = new ResizableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);

    const again = await keys.ensureUserKey(userId);

    expect(again).toEqual({ created: false, keyId: first.keyId });
    expect(provider.keys.size).toBe(1);
    const wallet = await readWallet();
    // Same key, same counter: the whole capacity is its limit, nothing carried.
    expect(wallet?.managedKeyLimitMicroUsd).toBe(Number(wallet?.rawCapacityMicroUsd));
    expect(wallet?.rawUsageBeforeKeyMicroUsd).toBe(0);
    expect(provider.keys.get(first.keyId!)!.limitUsd * 1_000_000).toBe(
      Number(wallet?.rawCapacityMicroUsd),
    );

    // Spend reads the same as it would across two keys: $4 raw at 1.25x.
    const remaining = await keys.getUserRemaining(userId);
    expect(remaining.usageMicroUsd).toBe(usd(5));
  });

  it('does not touch the key when the wallet is not being topped up', async () => {
    const provider = new ResizableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    await keys.ensureUserKey(userId);

    await keys.ensureUserKey(userId);

    expect(provider.resizes).toHaveLength(0);
  });

  it('an ambiguous raise is not retried, keeps the key, and heals the stored limit from a live read', async () => {
    const provider = new ResizableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    await creditUser(10);
    provider.resizeMode = 'ambiguous';

    const again = await keys.ensureUserKey(userId);

    // Healed from a live read, but still reported so the caller re-checks (N7).
    expect(again).toEqual({ created: false, keyId: first.keyId, unverified: true });
    expect(provider.resizes).toHaveLength(1);
    expect(provider.keys.size).toBe(1);
    // The raise did land upstream; the stored limit now says so.
    const wallet = await readWallet();
    expect(wallet?.managedKeyLimitMicroUsd).toBe(
      Math.round(provider.keys.get(first.keyId!)!.limitUsd * 1_000_000),
    );
  });

  it('a refused resize falls back to mint-then-delete with the stored limit restored', async () => {
    const provider = new ResizableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);
    provider.resizeMode = 'refuse';

    const second = await keys.ensureUserKey(userId);

    expect(second.created).toBe(true);
    expect([...provider.keys.keys()]).toEqual([second.keyId]);
    // The rotation read the old key against its real limit, so the carry is exact.
    expect((await readWallet())?.rawUsageBeforeKeyMicroUsd).toBe(usd(4));
  });

  it('stays on rotation while the flag is off', async () => {
    resizeFlag.AICO_CVC_RESIZE_IN_PLACE = false;
    const provider = new ResizableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(10);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);
    await creditUser(10);

    const second = await keys.ensureUserKey(userId);

    expect(second.keyId).not.toBe(first.keyId);
    expect(provider.resizes).toHaveLength(0);
  });
});

const setupMember = async () => {
  const orgModel = new OrganizationModel(db);
  const org = await orgModel.createOrganization({ name: 'Imm Org', ownerUserId: userId });
  await orgModel.addManualCredit({
    amountMicroUsd: usd(100),
    amountToman: 5_000_000,
    createdByUserId: userId,
    fxRateTomanPerUsd: 50_000,
    orgId: org.id,
  });
  const invite = await orgModel.createInvite({
    identifierType: 'email',
    identifierValue: 'imm-member@example.com',
    invitedByUserId: userId,
    orgId: org.id,
    role: 'member',
  });
  const { member } = await orgModel.acceptInvite({
    email: 'imm-member@example.com',
    token: invite.token,
    userId: memberUserId,
  });
  const allocate = (amountUsd: number) =>
    orgModel.allocateMemberCredit({
      createdByUserId: userId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: usd(amountUsd),
    });
  await allocate(12);
  return { allocate, member, org, orgModel };
};

describe('immutable-limit provider — member budgets', () => {
  it('mints against the cycle cap and records the limit', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, orgModel } = await setupMember();

    const created = await keys.ensureMemberKey(member.id);
    expect(created.created).toBe(true);

    const budget = await orgModel.getMemberBudget(member.id);
    // CVC sizes and meters the $12 allowance at the same 1.25x rate.
    expect(budget?.checkpointMultiplierBp).toBe(12_500);
    expect(budget?.managedKeyLimitMicroUsd).toBe(usd(9.6));
    expect(provider.keys.get(created.keyId!)!.limitUsd).toBe(9.6);
  });

  it('moves the checkpoint baseline to the counter at a period boundary, not to zero', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);

    const settled = await keys.settleMemberPeriod(member.id);

    // Zeroing here would re-meter the $3 the closing cycle already settled.
    expect(settled?.nextCycleBaselineMicroUsd).toBe(usd(3));
    expect(settled?.usageMicroUsd).toBe(usd(3.75));
  });

  it('carries billed usage into the checkpoint when a budget increase forces a new key', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { allocate, member, orgModel } = await setupMember();
    const first = await keys.ensureMemberKey(member.id);
    provider.spend(first.keyId!, 4);

    await allocate(24);
    const second = await keys.ensureMemberKey(member.id);

    expect(second.keyId).not.toBe(first.keyId);
    const budget = await orgModel.getMemberBudget(member.id);
    // $4 raw already spent, billed at 1.25x, frozen before the new baseline.
    expect(Number(budget?.billedUsageBeforeBaselineMicroUsd)).toBe(usd(5));
    expect(Number(budget?.usageBaselineMicroUsd)).toBe(0);
    // The replacement covers only what the cycle has left: ($24 − $5) / 1.25.
    expect(Number(budget?.managedKeyLimitMicroUsd)).toBe(usd(15.2));
  });

  it('freezes a disabled member key by secret and unfreezes it once the budget is active', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);

    await keys.disableMemberKey(member.id);
    expect(provider.frozen.has(created.keyId!)).toBe(true);

    const again = await keys.ensureMemberKey(member.id);
    expect(again.keyId).toBe(created.keyId);
    expect(provider.frozen.has(created.keyId!)).toBe(false);
  });

  it('re-activating a suspended org unfreezes its funded member keys', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, org, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);

    await orgModel.setOrganizationStatus(org.id, 'suspended');
    await keys.disableAllOrgMemberKeys(org.id);
    expect(provider.frozen.has(created.keyId!)).toBe(true);

    await orgModel.setOrganizationStatus(org.id, 'active');
    const result = await keys.ensureAllOrgMemberKeys(org.id);

    expect(result).toEqual({ queued: 0, synced: 1 });
    expect(provider.frozen.has(created.keyId!)).toBe(false);
  });

  it('does not unfreeze a member key while the org is suspended', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, org, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);

    await orgModel.setOrganizationStatus(org.id, 'suspended');
    await keys.disableAllOrgMemberKeys(org.id);
    await keys.ensureMemberKey(member.id);

    expect(provider.frozen.has(created.keyId!)).toBe(true);
  });

  it("freezes a deactivated user's org key and unfreezes it on reactivation", async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);

    await db.update(users).set({ banned: true }).where(eq(users.id, memberUserId));
    expect(await keys.disableAllUserMemberKeys(memberUserId)).toEqual({ queued: 0 });
    expect(provider.frozen.has(created.keyId!)).toBe(true);

    // A banned user's key stays frozen whichever path asks.
    await keys.ensureMemberKey(member.id);
    expect(provider.frozen.has(created.keyId!)).toBe(true);

    await db.update(users).set({ banned: false }).where(eq(users.id, memberUserId));
    expect(await keys.ensureAllUserMemberKeys(memberUserId)).toEqual({ queued: 0, synced: 1 });
    expect(provider.frozen.has(created.keyId!)).toBe(false);
  });

  it('does not unfreeze the key of a member being removed', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);

    await keys.disableMemberKey(member.id);
    await db
      .update(organizationMembers)
      .set({ status: 'revocation_pending' })
      .where(eq(organizationMembers.id, member.id));
    await keys.ensureMemberKey(member.id);

    expect(provider.frozen.has(created.keyId!)).toBe(true);
  });

  it('settles a member key that renewal froze, although a frozen key cannot read its balance', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);
    // What renewal does before settling, so the reading is final.
    await keys.disableMemberKey(member.id);

    const settled = await keys.settleMemberPeriod(member.id);

    expect(settled?.nextCycleBaselineMicroUsd).toBe(usd(3));
    expect(settled?.usageMicroUsd).toBe(usd(3.75));
    expect(provider.frozen.has(created.keyId!)).toBe(true);
  });

  it('reclaims a member whose key removal already froze, although a frozen key cannot read its balance', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, org } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);
    // What `removeMember` does before enqueueing the reclaim.
    await keys.disableMemberKey(member.id);

    const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });

    // $12 cap − $3 raw × 1.25.
    expect(reclaimed?.remainingMicroUsd).toBe(usd(8.25));
    expect(reclaimed?.usageMicroUsd).toBe(usd(3.75));
    expect(provider.frozen.has(created.keyId!)).toBe(true);
  });

  it('AICO_FIX_R1_FROZEN_RECLAIM=0 restores the old peek-then-disable reclaim', async () => {
    const flags = aicoEnv as { AICO_FIX_R1_FROZEN_RECLAIM: boolean };
    flags.AICO_FIX_R1_FROZEN_RECLAIM = false;
    try {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member, org } = await setupMember();
      await keys.ensureMemberKey(member.id);
      await keys.disableMemberKey(member.id);

      await expect(
        keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id }),
      ).rejects.toThrow();
    } finally {
      flags.AICO_FIX_R1_FROZEN_RECLAIM = true;
    }
  });

  describe('R1 fallback when the frozen key cannot be read', () => {
    /** A removed member whose $3 raw ($3.75 billed) was synced before removal. */
    const removedAfterSync = async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member, org, orgModel } = await setupMember();
      const created = await keys.ensureMemberKey(member.id);
      provider.spend(created.keyId!, 3);
      await keys.syncMemberCycleUsage(member.id);
      await keys.disableMemberKey(member.id);
      await orgModel.removeMember({ orgId: org.id, memberId: member.id });
      return { created, keys, member, org, orgModel, provider };
    };

    const reclaimJob = (orgId: string, orgMemberId: string) =>
      db.insert(aicoKeyOutbox).values({
        action: 'reclaim_member',
        nextAttemptAt: new Date(Date.now() - 1000),
        orgId,
        orgMemberId,
        status: 'pending',
      });

    it('settles from the last synced usage once, marked estimated, with an alert', async () => {
      const { keys, member, org, orgModel, provider } = await removedAfterSync();
      // The freeze lands; the read through it is refused.
      provider.editRejects = new CheapVibeCodeApiError(400, 'Bad Request', 'key_inactive');
      provider.editsAllowed = 1;
      const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);

      await reclaimJob(org.id, member.id);
      await processKeyOutbox(db, { keyService: keys });

      // $12 cap − $3.75 synced usage.
      const after = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);
      expect(after).toBe(before + usd(8.25));
      expect((await orgModel.getMemberBudget(member.id))?.renewalStatus).toBe('settled');
      const ledgerRow = await db.query.walletTransactions.findFirst({
        where: eq(walletTransactions.orgMemberId, member.id),
        orderBy: (t, { desc }) => [desc(t.createdAt)],
      });
      expect(ledgerRow?.type).toBe('reclaim');
      expect(ledgerRow?.metadata).toMatchObject({
        estimatedReclaim: {
          capMicroUsd: usd(12),
          pendingMicroUsd: 0,
          refundedMicroUsd: usd(8.25),
          settledUsageMicroUsd: usd(3.75),
        },
      });
      const alert = await db.query.aicoSecurityAlertState.findFirst({
        where: eq(aicoSecurityAlertState.id, `reclaim.estimated:${member.id}`),
      });
      expect(alert).toBeDefined();

      // A second job for the same member cannot credit it again.
      await reclaimJob(org.id, member.id);
      await processKeyOutbox(db, { keyService: keys });
      expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(after);
    });

    it('refuses to guess when the usage was never synced', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member, org } = await setupMember();
      await keys.ensureMemberKey(member.id);
      await keys.disableMemberKey(member.id);
      provider.editRejects = new CheapVibeCodeApiError(400, 'Bad Request', 'key_inactive');
      provider.editsAllowed = 1;

      await expect(
        keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id }),
      ).rejects.toThrow('RECLAIM_USAGE_NEVER_SYNCED');
      const alert = await db.query.aicoSecurityAlertState.findFirst({
        where: eq(aicoSecurityAlertState.id, `reclaim.manual_settlement:${member.id}`),
      });
      expect(alert).toBeDefined();
    });

    it('accepts a CVC refusal relayed by the control-plane proxy', async () => {
      const { keys, member, org, provider } = await removedAfterSync();
      provider.editRejects = Object.assign(
        new Error('Control plane CheapVibeCode proxy 400: Bad Request'),
        { gatewayCode: 'cheapvibecode_rejected', status: 400 },
      );
      provider.editsAllowed = 1;

      const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });

      expect(reclaimed?.remainingMicroUsd).toBe(usd(8.25));
      expect(reclaimed?.estimated?.refundedMicroUsd).toBe(usd(8.25));
    });

    it.each([
      ['an edit with an unknown outcome', () => new CheapVibeCodeAmbiguousEditError(502)],
      [
        'the control plane refusing our service token',
        () =>
          Object.assign(new Error('Control plane CheapVibeCode proxy 401: Unauthorized'), {
            gatewayCode: 'unauthorized',
            status: 401,
          }),
      ],
      ['a CVC outage', () => new CheapVibeCodeApiError(503, 'Service Unavailable', null)],
    ])('does not estimate on %s', async (_, makeError) => {
      const { keys, member, org, provider } = await removedAfterSync();
      const error = makeError();
      provider.editRejects = error;

      await expect(keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id })).rejects.toBe(
        error,
      );
    });

    describe('N3: a key left bigger than the cycle', () => {
      /** A shrink that never landed: the key still holds $100 raw against a $12 cap. */
      const oversizedKey = async () => {
        const ctx = await removedAfterSync();
        ctx.provider.keys.get(ctx.created.keyId!)!.limitUsd = 100;
        return ctx;
      };

      it('refunds at most what the cycle funded, with an alert', async () => {
        const { keys, member, org, orgModel } = await oversizedKey();
        const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);

        await reclaimJob(org.id, member.id);
        await processKeyOutbox(db, { keyService: keys });

        // $12 cap − $3.75 used — never the $121.25 the key still reports.
        expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(
          before + usd(8.25),
        );
        const alert = await db.query.aicoSecurityAlertState.findFirst({
          where: eq(aicoSecurityAlertState.id, `reclaim.refund_over_cap:${member.id}`),
        });
        expect(alert).toBeDefined();
      });

      it('AICO_FIX_SA_RECLAIM_GUARD=0 restores the uncapped refund', async () => {
        const flags = aicoEnv as { AICO_FIX_SA_RECLAIM_GUARD: boolean };
        flags.AICO_FIX_SA_RECLAIM_GUARD = false;
        try {
          const { keys, member, org } = await oversizedKey();

          const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });

          expect(reclaimed?.remainingMicroUsd).toBe(usd(121.25));
        } finally {
          flags.AICO_FIX_SA_RECLAIM_GUARD = true;
        }
      });
    });

    describe('N4: the budget changes between the key read and the refund', () => {
      it('does not settle a budget a renewal moved on since its key was read', async () => {
        const { keys, member, org, orgModel } = await removedAfterSync();
        const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });
        // A renewal commits in between: refund paid, new cycle funded.
        await db
          .update(memberBudgets)
          .set({ ledgerEpoch: sql`${memberBudgets.ledgerEpoch} + 1`, settledUsageMicroUsd: 0 })
          .where(eq(memberBudgets.orgMemberId, member.id));
        const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);

        await expect(
          orgModel.reclaimMemberRemainingCredit({
            expected: reclaimed?.expected,
            orgId: org.id,
            orgMemberId: member.id,
            remainingMicroUsd: reclaimed?.remainingMicroUsd ?? 0,
          }),
        ).rejects.toThrow('BUDGET_CHANGED_DURING_RECLAIM');

        expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(before);
        expect((await orgModel.getMemberBudget(member.id))?.renewalStatus).not.toBe('settled');
      });

      it('does not drop an allocation raised since the key was read', async () => {
        const { keys, member, org, orgModel } = await removedAfterSync();
        const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });
        await db
          .update(memberBudgets)
          .set({ periodAmountMicroUsd: usd(20), reservedMicroUsd: usd(20) })
          .where(eq(memberBudgets.orgMemberId, member.id));

        await expect(
          orgModel.reclaimMemberRemainingCredit({
            expected: reclaimed?.expected,
            orgId: org.id,
            orgMemberId: member.id,
            remainingMicroUsd: reclaimed?.remainingMicroUsd ?? 0,
          }),
        ).rejects.toThrow('BUDGET_CHANGED_DURING_RECLAIM');
      });

      it('settles normally when nothing changed', async () => {
        const { keys, member, org, orgModel } = await removedAfterSync();
        const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);
        const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });

        await orgModel.reclaimMemberRemainingCredit({
          expected: reclaimed?.expected,
          orgId: org.id,
          orgMemberId: member.id,
          remainingMicroUsd: reclaimed?.remainingMicroUsd ?? 0,
        });

        expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(
          before + usd(8.25),
        );
      });
    });

    describe('N2: the freeze itself is refused', () => {
      it.each([
        ['CheapVibeCode', () => new CheapVibeCodeApiError(400, 'Bad Request', 'key_inactive')],
        [
          'the control-plane proxy',
          () =>
            Object.assign(new Error('Control plane CheapVibeCode proxy 400: Bad Request'), {
              gatewayCode: 'cheapvibecode_rejected',
              status: 400,
            }),
        ],
      ])('credits nothing and keeps the key when %s refuses the freeze', async (_, makeError) => {
        const { keys, member, org, orgModel, provider } = await removedAfterSync();
        const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);
        const budgetBefore = await orgModel.getMemberBudget(member.id);
        provider.editRejects = makeError();

        await reclaimJob(org.id, member.id);
        await processKeyOutbox(db, { keyService: keys });

        // The key may still be live: an estimate here would refund money the
        // member can go on spending, and drop the secret needed to freeze it.
        expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(before);
        const budget = await orgModel.getMemberBudget(member.id);
        expect(budget?.renewalStatus).not.toBe('settled');
        expect(budget?.openrouterKeyCiphertext).toBe(budgetBefore?.openrouterKeyCiphertext);
        const job = await db.query.aicoKeyOutbox.findFirst({
          where: eq(aicoKeyOutbox.orgMemberId, member.id),
        });
        expect(job?.status).toBe('pending');
      });

      it('settles from the last synced usage when the key is already gone upstream', async () => {
        const { keys, member, org, provider } = await removedAfterSync();
        provider.editRejects = new CheapVibeCodeApiError(404, 'Not Found', null);

        const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });

        expect(reclaimed?.estimated?.refundedMicroUsd).toBe(usd(8.25));
      });

      it('AICO_FIX_SA_RECLAIM_GUARD=0 restores the estimate on a refused freeze', async () => {
        const flags = aicoEnv as { AICO_FIX_SA_RECLAIM_GUARD: boolean };
        flags.AICO_FIX_SA_RECLAIM_GUARD = false;
        try {
          const { keys, member, org, provider } = await removedAfterSync();
          provider.editRejects = new CheapVibeCodeApiError(400, 'Bad Request', 'key_inactive');

          const reclaimed = await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });

          expect(reclaimed?.estimated?.refundedMicroUsd).toBe(usd(8.25));
        } finally {
          flags.AICO_FIX_SA_RECLAIM_GUARD = true;
        }
      });
    });
  });

  it('a reclaim_member outbox job settles the removed member and credits the org', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, org, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);
    await keys.disableMemberKey(member.id);
    const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);
    await orgModel.removeMember({ orgId: org.id, memberId: member.id });
    await db.insert(aicoKeyOutbox).values({
      action: 'reclaim_member',
      nextAttemptAt: new Date(Date.now() - 1000),
      openrouterKeyId: created.keyId,
      orgId: org.id,
      orgMemberId: member.id,
      status: 'pending',
    });

    await processKeyOutbox(db, { keyService: keys });

    const job = await db.query.aicoKeyOutbox.findFirst({
      where: eq(aicoKeyOutbox.orgMemberId, member.id),
    });
    expect(job?.status).toBe('succeeded');
    expect((await orgModel.getMemberBudget(member.id))?.renewalStatus).toBe('settled');
    expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(
      before + usd(8.25),
    );
  });

  it('carries old-rate usage into a replacement metered at the active rate', async () => {
    const provider = new ImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { allocate, member, orgModel } = await setupMember();
    const first = await keys.ensureMemberKey(member.id);
    await db
      .update(memberBudgets)
      .set({ checkpointMultiplierBp: 12_000 })
      .where(eq(memberBudgets.orgMemberId, member.id));
    provider.spend(first.keyId!, 4);
    await allocate(24);

    const next = await keys.ensureMemberKey(member.id);
    expect(next.keyId).not.toBe(first.keyId);
    expect(provider.keys.get(next.keyId!)!.limitUsd).toBe(15.36);
    expect((await orgModel.getMemberBudget(member.id))?.checkpointMultiplierBp).toBe(12_500);
    provider.spend(next.keyId!, 1);
    expect((await keys.syncMemberCycleUsage(member.id))?.settledUsageMicroUsd).toBe(usd(6.05));
  });

  it("a re-allocated member gets a key sized to the cap, not the old key's lifetime baseline", async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { allocate, member, orgModel } = await setupMember();
    await keys.ensureMemberKey(member.id);
    // The state a reclaim leaves after many renewals moved the baseline onto
    // the old key's lifetime counter: key cleared, checkpoint kept.
    await db
      .update(memberBudgets)
      .set({
        isActive: false,
        openrouterKeyCiphertext: null,
        openrouterKeyId: null,
        periodAmountMicroUsd: 0,
        renewalStatus: 'settled',
        reservedMicroUsd: 0,
        settledUsageMicroUsd: 0,
        usageBaselineMicroUsd: usd(300),
      })
      .where(eq(memberBudgets.orgMemberId, member.id));

    await allocate(12);
    const created = await keys.ensureMemberKey(member.id);

    // $12 at 1.25x buys $9.60 raw on a key whose counter starts at zero.
    expect(provider.keys.get(created.keyId!)!.limitUsd).toBe(9.6);
    const budget = await orgModel.getMemberBudget(member.id);
    expect(Number(budget?.usageBaselineMicroUsd)).toBe(0);
    expect(Number(budget?.managedKeyLimitMicroUsd)).toBe(usd(9.6));
    // Spend on the new key is metered from its first dollar.
    provider.spend(created.keyId!, 2);
    const synced = await keys.syncMemberCycleUsage(member.id);
    expect(Number(synced?.settledUsageMicroUsd)).toBe(usd(2.5));
  });

  it('a revoke that commits while renewal is settling is not refunded twice or re-activated', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, org, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);
    await db
      .update(memberBudgets)
      .set({ nextRenewalAt: new Date(Date.now() - 60_000) })
      .where(eq(memberBudgets.orgMemberId, member.id));
    const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);

    // The manager revokes the member between the renewal's settle and its
    // funding transaction.
    const settle = keys.settleMemberPeriod;
    keys.settleMemberPeriod = async (orgMemberId) => {
      const settled = await settle(orgMemberId);
      await orgModel.reclaimMemberRemainingCredit({
        createdByUserId: userId,
        orgId: org.id,
        orgMemberId,
        remainingMicroUsd: usd(8.25),
      });
      return settled;
    };

    const [result] = await processDueRenewals(db, { keyService: keys });

    expect(result?.status).toBe('failed');
    const budget = await orgModel.getMemberBudget(member.id);
    expect(budget?.renewalStatus).toBe('settled');
    expect(Number(budget?.periodAmountMicroUsd)).toBe(0);
    // Credited once, by the revoke — not again by the renewal.
    expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(
      before + usd(8.25),
    );
  });

  it('a revoke that commits before renewal marks the batch pending keeps the budget settled', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, org, orgModel } = await setupMember();
    await keys.ensureMemberKey(member.id);
    await db
      .update(memberBudgets)
      .set({ nextRenewalAt: new Date(Date.now() - 60_000) })
      .where(eq(memberBudgets.orgMemberId, member.id));
    const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd);

    // Runs after the due budgets are read and before they are marked
    // `renewal_pending`: claiming the batch sits between the two.
    let revoked = false;
    const racingDb = new Proxy(db, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop !== 'insert') return typeof value === 'function' ? value.bind(target) : value;
        return (table: unknown) => {
          if (table === aicoRenewalBatches && !revoked) {
            revoked = true;
            const insert = target.insert(table as typeof aicoRenewalBatches);
            return {
              values: (values: typeof aicoRenewalBatches.$inferInsert) => {
                const chain = insert.values(values);
                return {
                  onConflictDoNothing: (
                    config: Parameters<typeof chain.onConflictDoNothing>[0],
                  ) => ({
                    returning: async () => {
                      await orgModel.reclaimMemberRemainingCredit({
                        orgId: org.id,
                        orgMemberId: member.id,
                        remainingMicroUsd: usd(12),
                      });
                      return chain.onConflictDoNothing(config).returning();
                    },
                  }),
                };
              },
            };
          }
          return target.insert(table as never);
        };
      },
    }) as LobeChatDatabase;

    await processDueRenewals(racingDb, { keyService: keys });
    expect(revoked).toBe(true);

    const budget = await orgModel.getMemberBudget(member.id);
    expect(budget?.renewalStatus).toBe('settled');
    expect(budget?.isActive).toBe(false);
    expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(before + usd(12));
    // Settled stays settled: the next run does not pick it up again.
    expect(await processDueRenewals(db, { keyService: keys })).toEqual([]);
  });

  it('a rollback of R5 cannot renew or refund an already closed grant', async () => {
    const flags = aicoEnv as { AICO_FIX_R5_RENEWAL_LOCK: boolean };
    flags.AICO_FIX_R5_RENEWAL_LOCK = false;
    try {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member, org, orgModel } = await setupMember();
      await keys.ensureMemberKey(member.id);
      await db
        .update(memberBudgets)
        .set({ nextRenewalAt: new Date(Date.now() - 60_000) })
        .where(eq(memberBudgets.orgMemberId, member.id));
      const settle = keys.settleMemberPeriod;
      keys.settleMemberPeriod = async (orgMemberId) => {
        const settled = await settle(orgMemberId);
        await orgModel.reclaimMemberRemainingCredit({
          orgId: org.id,
          orgMemberId,
          remainingMicroUsd: usd(12),
        });
        return settled;
      };

      const [result] = await processDueRenewals(db, { keyService: keys });

      expect(result?.status).toBe('failed');
      expect((await orgModel.getMemberBudget(member.id))?.renewalStatus).toBe('settled');
      expect((await orgModel.getById(org.id))?.walletBalanceMicroUsd).toBe(usd(100));
    } finally {
      flags.AICO_FIX_R5_RENEWAL_LOCK = true;
    }
  });

  it('a member revoked after spending gets a key for the full re-allocated cap', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { allocate, member, org, orgModel } = await setupMember();
    const first = await keys.ensureMemberKey(member.id);
    // $9 of the $9.60 raw limit costs $11.25 of the $12 cap, synced and then
    // revoked — the settled budget keeps that usage.
    provider.spend(first.keyId!, 9);
    await keys.syncMemberCycleUsage(member.id);
    await keys.reclaimMemberKey({ orgId: org.id, orgMemberId: member.id });
    await orgModel.reclaimMemberRemainingCredit({
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: usd(0.75),
    });
    expect(Number((await orgModel.getMemberBudget(member.id))?.settledUsageMicroUsd)).toBe(
      usd(11.25),
    );

    // Less than the closed cycle already spent: before R7 this minted nothing.
    await allocate(6);
    const created = await keys.ensureMemberKey(member.id);

    expect(created.created).toBe(true);
    // The new key has $4.80 in raw capacity for a $6 cap.
    expect(provider.keys.get(created.keyId!)!.limitUsd).toBe(4.8);
  });

  it('never renews a member who is being removed', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member } = await setupMember();
    await keys.ensureMemberKey(member.id);
    await db
      .update(organizationMembers)
      .set({ status: 'revocation_pending' })
      .where(eq(organizationMembers.id, member.id));
    await db
      .update(memberBudgets)
      .set({ nextRenewalAt: new Date(Date.now() - 60_000) })
      .where(eq(memberBudgets.orgMemberId, member.id));

    const results = await processDueRenewals(db, { keyService: keys });

    expect(results).toEqual([]);
  });

  it('renews a CVC member budget end to end instead of failing settlement on the frozen key', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);
    await db
      .update(memberBudgets)
      .set({ nextRenewalAt: new Date(Date.now() - 60_000) })
      .where(eq(memberBudgets.orgMemberId, member.id));

    const [result] = await processDueRenewals(db, { keyService: keys });

    expect(result?.status).toBe('funded');
    const budget = await orgModel.getMemberBudget(member.id);
    expect(budget?.renewalStatus).toBe('active');
    expect(budget?.isActive).toBe(true);
    // The member leaves the boundary on a spendable key.
    expect(provider.frozen.has(budget!.openrouterKeyId!)).toBe(false);
  });

  it('deletes the retired member key once its replacement is persisted', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { allocate, member, orgModel } = await setupMember();
    const first = await keys.ensureMemberKey(member.id);
    provider.spend(first.keyId!, 4);
    await allocate(24);

    const second = await keys.ensureMemberKey(member.id);

    expect([...provider.keys.keys()]).toEqual([second.keyId]);
    expect(Number((await orgModel.getMemberBudget(member.id))?.managedKeyLimitMicroUsd)).toBe(
      usd(15.2),
    );
  });

  describe('resize in place (AICO_CVC_RESIZE_IN_PLACE)', () => {
    beforeEach(() => {
      resizeFlag.AICO_CVC_RESIZE_IN_PLACE = true;
    });
    afterEach(() => {
      resizeFlag.AICO_CVC_RESIZE_IN_PLACE = false;
    });

    it('preserves previous charges when a live counter moves to the CVC rate', async () => {
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member, orgModel } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      await db
        .update(memberBudgets)
        .set({ checkpointMultiplierBp: 12_000 })
        .where(eq(memberBudgets.orgMemberId, member.id));
      provider.spend(first.keyId!, 4);

      // A failed read must not reprice the counter or resize the key on a guess.
      provider.readFails = true;
      expect(await keys.ensureMemberKey(member.id)).toMatchObject({
        created: false,
        keyId: first.keyId,
        unverified: true,
      });
      expect(provider.resizes).toHaveLength(0);
      expect((await orgModel.getMemberBudget(member.id))?.checkpointMultiplierBp).toBe(12_000);

      provider.readFails = false;
      expect((await keys.ensureMemberKey(member.id)).keyId).toBe(first.keyId);
      // $4 raw already spent at 1.20x leaves $7.20 billed, or $5.76 raw, for future calls.
      expect(provider.keys.get(first.keyId!)!.limitUsd).toBe(9.76);
      expect(await orgModel.getMemberBudget(member.id)).toMatchObject({
        billedUsageBeforeBaselineMicroUsd: usd(4.8),
        checkpointMultiplierBp: 12_500,
        usageBaselineMicroUsd: usd(4),
      });
      provider.spend(first.keyId!, 1);
      expect((await keys.syncMemberCycleUsage(member.id))?.settledUsageMicroUsd).toBe(usd(6.05));
    });

    it('keeps a replacement key when a late resize responds for the old key', async () => {
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { allocate, member, orgModel } = await setupMember();
      await keys.ensureMemberKey(member.id);
      await allocate(24);
      const resize = provider.resizeKey;
      provider.resizeKey = async (params) => {
        const reply = await resize(params);
        await orgModel.updateMemberOpenRouterKey({
          ciphertext: 'replacement',
          keyId: 'new-key',
          managedKeyLimitMicroUsd: usd(8),
          orgMemberId: member.id,
        });
        return reply;
      };

      expect((await keys.ensureMemberKey(member.id)).unverified).toBe(true);
      expect(await orgModel.getMemberBudget(member.id)).toMatchObject({
        managedKeyLimitMicroUsd: usd(8),
        openrouterKeyCiphertext: 'replacement',
        openrouterKeyId: 'new-key',
      });
    });

    it('a raised cap resizes the same key and keeps the checkpoint on its counter', async () => {
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { allocate, member, orgModel } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      provider.spend(first.keyId!, 4);
      await allocate(24);

      const again = await keys.ensureMemberKey(member.id);

      expect(again).toEqual({ created: false, keyId: first.keyId });
      expect(provider.keys.size).toBe(1);
      const budget = await orgModel.getMemberBudget(member.id);
      // No rotation: nothing frozen into the checkpoint, the counter carries on.
      expect(Number(budget?.usageBaselineMicroUsd ?? 0)).toBe(0);
      expect(Number(budget?.billedUsageBeforeBaselineMicroUsd ?? 0)).toBe(0);
      // $24 at 1.25x buys $19.20 raw on the same counter — the $4 already used included.
      expect(Number(budget?.managedKeyLimitMicroUsd)).toBe(usd(19.2));
      expect(provider.keys.get(first.keyId!)!.limitUsd).toBe(19.2);
    });

    it('a cut cap reduces the same key, never below what it already used', async () => {
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { allocate, member, orgModel } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      provider.spend(first.keyId!, 4);
      await allocate(6);

      await keys.ensureMemberKey(member.id);

      expect(provider.keys.size).toBe(1);
      // The $6 cap covers $4 already spent and $0.80 of unused raw capacity.
      expect(provider.keys.get(first.keyId!)!.limitUsd).toBe(4.8);
      expect(Number((await orgModel.getMemberBudget(member.id))?.managedKeyLimitMicroUsd)).toBe(
        usd(4.8),
      );
    });

    it('a daily renewal resizes the key on the re-based counter without re-metering the closed cycle', async () => {
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      provider.spend(first.keyId!, 3);

      const settled = await keys.settleMemberPeriod(member.id);
      // What the renewal writes for the new cycle (see renewalScheduler).
      await db
        .update(memberBudgets)
        .set({
          billedUsageBeforeBaselineMicroUsd: 0,
          settledUsageMicroUsd: 0,
          usageBaselineMicroUsd: settled!.nextCycleBaselineMicroUsd,
        })
        .where(eq(memberBudgets.orgMemberId, member.id));

      const again = await keys.ensureMemberKey(member.id);

      expect(again.keyId).toBe(first.keyId);
      // The new cycle's $9.60 raw sits on top of the $3 the old one used.
      expect(provider.keys.get(first.keyId!)!.limitUsd).toBe(12.6);
      // Nothing spent yet this cycle, even though the key's counter reads $3.
      const synced = await keys.syncMemberCycleUsage(member.id);
      expect(Number(synced?.settledUsageMicroUsd)).toBe(0);
    });
  });

  describe('reissue (changed secret prefix)', () => {
    it('mints a replacement with the cycle headroom and deletes the old key', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member, orgModel } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      provider.spend(first.keyId!, 4);

      const outcome = await keys.reissueMemberKey(member.id);

      expect(outcome.status).toBe('reissued');
      expect(outcome.keyId).not.toBe(first.keyId);
      expect([...provider.keys.keys()]).toEqual([outcome.keyId]);
      // Of the $9.60 raw allowance, $4 is spent and $5.60 transfers to the new key.
      expect(provider.keys.get(outcome.keyId!)!.limitUsd).toBe(5.6);
      const budget = await orgModel.getMemberBudget(member.id);
      expect(budget?.openrouterKeyId).toBe(outcome.keyId);
      // The spend on the retired key is billed into the checkpoint, not forgotten.
      expect(Number(budget?.billedUsageBeforeBaselineMicroUsd)).toBe(usd(5));
    });

    it('leaves a budget that must not spend on its frozen key', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      await db
        .update(memberBudgets)
        .set({ renewalStatus: 'renewal_failed' })
        .where(eq(memberBudgets.orgMemberId, member.id));

      expect(await keys.reissueMemberKey(member.id)).toEqual({
        keyId: first.keyId,
        status: 'kept',
      });
      expect([...provider.keys.keys()]).toEqual([first.keyId]);
    });
  });
});

describe('admin key operations — personal wallet', () => {
  it('reissue mints a replacement with the unspent capacity and carries spend forward', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(12);
    const first = await keys.ensureUserKey(userId);
    provider.spend(first.keyId!, 4);

    const outcome = await keys.reissueUserKey(userId);

    expect(outcome.status).toBe('reissued');
    expect([...provider.keys.keys()]).toEqual([outcome.keyId]);
    // The $12 deposit bought $9.60 raw. Spending $4 leaves $5.60 on the new key.
    expect(provider.keys.get(outcome.keyId!)!.limitUsd).toBe(5.6);
    const wallet = await readWallet();
    expect(wallet?.openrouterKeyId).toBe(outcome.keyId);
    expect(wallet?.rawUsageBeforeKeyMicroUsd).toBe(usd(4));
  });

  it('reissue keeps a spent-out key and keeps the old key when the mint fails', async () => {
    const provider = new RevocableImmutableProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    await creditUser(12);
    const first = await keys.ensureUserKey(userId);

    provider.createFails = true;
    await expect(keys.reissueUserKey(userId)).rejects.toThrow(/409/);
    expect((await readWallet())?.openrouterKeyId).toBe(first.keyId);

    provider.createFails = false;
    provider.spend(first.keyId!, 10);
    expect(await keys.reissueUserKey(userId)).toEqual({ keyId: first.keyId, status: 'kept' });
  });

  describe('shrink after an admin debit', () => {
    const debit = (amountUsd: number) =>
      new AicoBillingModel(db).manualDebitUser({
        amountMicroUsd: usd(amountUsd),
        description: 'take back grant',
        idempotencyKey: `debit-${amountUsd}-${Math.random()}`,
        userId,
      });

    afterEach(() => {
      resizeFlag.AICO_CVC_RESIZE_IN_PLACE = false;
    });

    it.each(['raise', 'shrink'])(
      'preserves a replacement personal key during a late %s',
      async (operation) => {
        resizeFlag.AICO_CVC_RESIZE_IN_PLACE = true;
        const provider = new ResizableProvider();
        const keys = new AicoOpenRouterKeyService(db, provider);
        await creditUser(12);
        await keys.ensureUserKey(userId);
        if (operation === 'shrink') await debit(6);
        else await creditUser(12);
        const resize = provider.resizeKey;
        provider.resizeKey = async (params) => {
          const reply = await resize(params);
          await new AicoBillingModel(db).updateUserOpenRouterKey({
            ciphertext: 'replacement',
            keyId: 'new-key',
            managedKeyLimitMicroUsd: usd(8),
            userId,
          });
          return reply;
        };
        if (operation === 'shrink')
          expect((await keys.shrinkUserKey(userId)).status).toBe('ambiguous');
        else expect((await keys.ensureUserKey(userId)).unverified).toBe(true);
        expect(await readWallet()).toMatchObject({
          managedKeyLimitMicroUsd: usd(8),
          openrouterKeyCiphertext: 'replacement',
          openrouterKeyId: 'new-key',
        });
      },
    );

    it('reduces the same key in place', async () => {
      resizeFlag.AICO_CVC_RESIZE_IN_PLACE = true;
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(12);
      const first = await keys.ensureUserKey(userId);
      provider.spend(first.keyId!, 2);
      await debit(6);

      expect(await keys.shrinkUserKey(userId)).toEqual({
        keyId: first.keyId,
        status: 'resized',
      });
      // Removing half the grant reduces raw capacity from $9.60 to $4.80.
      expect(provider.keys.get(first.keyId!)!.limitUsd).toBe(4.8);
      expect((await readWallet())?.managedKeyLimitMicroUsd).toBe(usd(4.8));
    });

    it('freezes the key when a debit leaves nothing unspent and the limit cannot move', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(12);
      const first = await keys.ensureUserKey(userId);
      provider.spend(first.keyId!, 2);
      // Persist the $2.50 billed spend so the debit sees what is available.
      await keys.getUserRemaining(userId, { persist: true });
      await debit(9.5);

      await keys.shrinkUserKey(userId);

      // The old key still had $7.60 raw of headroom upstream; leaving it live
      // would let the user spend exactly what was just taken back.
      expect(provider.frozen.has(first.keyId!)).toBe(true);
    });

    it('reissues a smaller key where the limit cannot move', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(12);
      const first = await keys.ensureUserKey(userId);
      provider.spend(first.keyId!, 2);
      await debit(6);

      const outcome = await keys.shrinkUserKey(userId);

      expect(outcome.status).toBe('reissued');
      expect([...provider.keys.keys()]).toEqual([outcome.keyId]);
      // Of the $4.80 raw capacity, $2 was already spent on the retired key.
      expect(provider.keys.get(outcome.keyId!)!.limitUsd).toBe(2.8);
    });
  });
});

describe('Stage C: a key follows the money', () => {
  const debit = (amountUsd: number) =>
    new AicoBillingModel(db).manualDebitUser({
      amountMicroUsd: usd(amountUsd),
      description: 'take back grant',
      idempotencyKey: `stage-c-debit-${amountUsd}-${Math.random()}`,
      userId,
    });

  afterEach(() => {
    resizeFlag.AICO_CVC_RESIZE_IN_PLACE = false;
  });

  describe('N7: a personal credit the key could not follow is reported', () => {
    it('flags a raise whose outcome is unknown', async () => {
      resizeFlag.AICO_CVC_RESIZE_IN_PLACE = true;
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(10);
      await keys.ensureUserKey(userId);
      provider.resizeMode = 'ambiguous';
      await creditUser(10);

      const result = await keys.ensureUserKey(userId);

      expect(result.unverified).toBe(true);
    });

    it('flags a funded wallet whose key cannot be read', async () => {
      const provider = new ImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(10);
      const first = await keys.ensureUserKey(userId);
      await creditUser(10);
      provider.readFails = true;

      const result = await keys.ensureUserKey(userId);

      // The wallet is funded behind a key that was not raised, and nothing was
      // minted on a guess.
      expect(result).toEqual({ created: false, keyId: first.keyId, unverified: true });
      expect(provider.keys.size).toBe(1);
    });

    it('does not flag a clean top-up or an untouched key', async () => {
      const provider = new ImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(10);
      await keys.ensureUserKey(userId);

      expect((await keys.ensureUserKey(userId)).unverified).toBeUndefined();
      await creditUser(10);
      expect((await keys.ensureUserKey(userId)).unverified).toBeUndefined();
    });
  });

  describe('W2 gap: a shrink the key could not be read for', () => {
    it('freezes the key when the debit left no capacity, whether or not it can be read', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(12);
      const first = await keys.ensureUserKey(userId);
      await debit(12);
      provider.readFails = true;

      const outcome = await keys.shrinkUserKey(userId);

      expect(provider.frozen.has(first.keyId!)).toBe(true);
      expect(outcome.unverified).toBeUndefined();
    });

    it('reports a partial debit it could not apply, so the caller retries', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(12);
      const first = await keys.ensureUserKey(userId);
      await debit(6);
      provider.readFails = true;

      const outcome = await keys.shrinkUserKey(userId);

      expect(outcome).toEqual({ keyId: first.keyId, status: 'kept', unverified: true });
    });
  });

  describe('R8: a cut cap the key could not follow', () => {
    it('replaces a key that kept refunded headroom when the limit cannot move', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { allocate, member, orgModel } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);
      await allocate(6);

      const again = await keys.ensureMemberKey(member.id);

      // The new $6 cap buys $4.80 raw. The old key still carried $9.60.
      expect(again.created).toBe(true);
      expect(again.keyId).not.toBe(first.keyId);
      expect([...provider.keys.keys()]).toEqual([again.keyId]);
      expect(provider.keys.get(again.keyId!)!.limitUsd).toBe(4.8);
      expect(Number((await orgModel.getMemberBudget(member.id))?.managedKeyLimitMicroUsd)).toBe(
        usd(4.8),
      );
    });

    it('leaves a key alone while it is within a percent of what the cycle needs', async () => {
      const provider = new RevocableImmutableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { member } = await setupMember();
      const first = await keys.ensureMemberKey(member.id);

      const again = await keys.ensureMemberKey(member.id);

      expect(again).toEqual({ created: false, keyId: first.keyId });
      expect(provider.keys.size).toBe(1);
    });

    it('flags a reduction whose outcome is unknown', async () => {
      resizeFlag.AICO_CVC_RESIZE_IN_PLACE = true;
      const provider = new ResizableProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const { allocate, member } = await setupMember();
      await keys.ensureMemberKey(member.id);
      await allocate(6);
      provider.resizeMode = 'ambiguous';

      const result = await keys.ensureMemberKey(member.id);

      expect(result.unverified).toBe(true);
    });
  });

  describe('C7: two instances minting a key for the same subject', () => {
    /** The other instance persists its own key while this one is mid-mint. */
    class RacingProvider extends RevocableImmutableProvider {
      onCreate: () => Promise<void> = async () => {};

      constructor() {
        super();
        const mint = this.createKey;
        this.createKey = async (params) => {
          const created = await mint(params);
          await this.onCreate();
          return created;
        };
      }
    }

    it('keeps the key that was persisted first and retires the loser', async () => {
      const provider = new RacingProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      await creditUser(10);
      provider.onCreate = async () => {
        await db
          .update(userWallets)
          .set({
            managedKeyProviderId: 'cheapvibecode',
            openrouterKeyCiphertext: 'winner-cipher',
            openrouterKeyId: 'winner-key',
          })
          .where(eq(userWallets.userId, userId));
        provider.onCreate = async () => {};
      };

      const result = await keys.ensureUserKey(userId);

      expect(result).toEqual({ created: false, keyId: 'winner-key' });
      expect((await readWallet())?.openrouterKeyId).toBe('winner-key');
      // The key this instance minted is deleted, not left spending unmetered.
      expect(provider.keys.size).toBe(0);
    });

    it('does the same for a member budget', async () => {
      const provider = new RacingProvider();
      const keys = new AicoOpenRouterKeyService(db, provider);
      const orgModel = new OrganizationModel(db);
      const org = await orgModel.createOrganization({ name: 'Race Org', ownerUserId: userId });
      await orgModel.addManualCredit({
        amountMicroUsd: usd(100),
        amountToman: 5_000_000,
        createdByUserId: userId,
        fxRateTomanPerUsd: 50_000,
        orgId: org.id,
      });
      const invite = await orgModel.createInvite({
        identifierType: 'email',
        identifierValue: 'imm-member@example.com',
        invitedByUserId: userId,
        orgId: org.id,
        role: 'member',
      });
      const { member } = await orgModel.acceptInvite({
        email: 'imm-member@example.com',
        token: invite.token,
        userId: memberUserId,
      });
      await orgModel.allocateMemberCredit({
        createdByUserId: userId,
        orgId: org.id,
        orgMemberId: member.id,
        period: 'daily',
        periodAmountMicroUsd: usd(12),
      });
      provider.onCreate = async () => {
        await db
          .update(memberBudgets)
          .set({
            managedKeyProviderId: 'cheapvibecode',
            openrouterKeyCiphertext: 'winner-cipher',
            openrouterKeyId: 'winner-key',
          })
          .where(eq(memberBudgets.orgMemberId, member.id));
        provider.onCreate = async () => {};
      };

      const result = await keys.ensureMemberKey(member.id);

      expect(result).toEqual({ created: false, keyId: 'winner-key' });
      expect(provider.keys.size).toBe(0);
    });
  });
});

describe('Stage D: usage sync against a budget that moved on', () => {
  /** A provider whose key read lands while something else changes the budget. */
  class BusyProvider extends RevocableImmutableProvider {
    duringRead: () => Promise<void> = async () => {};

    constructor() {
      super();
      const read = this.getKey;
      this.getKey = async (credential) => {
        const info = await read(credential);
        await this.duringRead();
        return info;
      };
    }
  }

  it('D5: a sync that read the key before a renewal does not write the old cycle into the new one', async () => {
    const provider = new BusyProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);
    // What renewal commits: a fresh cycle (usage zeroed) and a new epoch.
    provider.duringRead = async () => {
      await db
        .update(memberBudgets)
        .set({
          ledgerEpoch: sql`${memberBudgets.ledgerEpoch} + 1`,
          settledUsageMicroUsd: 0,
          usageBaselineMicroUsd: usd(3),
        })
        .where(eq(memberBudgets.orgMemberId, member.id));
      provider.duringRead = async () => {};
    };

    await keys.syncMemberCycleUsage(member.id);

    const budget = await orgModel.getMemberBudget(member.id);
    expect(Number(budget?.settledUsageMicroUsd)).toBe(0);
    expect(Number(budget?.usageBaselineMicroUsd)).toBe(usd(3));
  });

  it('D5: a sync with nothing in between still records usage', async () => {
    const provider = new BusyProvider();
    const keys = new AicoOpenRouterKeyService(db, provider);
    const { member, orgModel } = await setupMember();
    const created = await keys.ensureMemberKey(member.id);
    provider.spend(created.keyId!, 3);

    await keys.syncMemberCycleUsage(member.id);

    expect(Number((await orgModel.getMemberBudget(member.id))?.settledUsageMicroUsd)).toBe(
      usd(3.75),
    );
  });
});
