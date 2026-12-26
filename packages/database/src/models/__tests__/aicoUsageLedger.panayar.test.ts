/**
 * Hidden Panayar-only 3rd wallet — atomic hold-and-settle, concurrency, request caps,
 * expiry, and isolation from user wallet usage history and org reports.
 */
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import { panayarWallets, usageHolds, usageLogs } from '../../schemas/aicoOrganization';
import type { LobeChatDatabase } from '../../type';
import { AicoBillingModel } from '../aicoBilling';
import { AicoUsageLedgerModel, type HoldSubject, type PlaceHoldParams } from '../aicoUsageLedger';
import { cleanupAicoTables, seedUsers } from './aico.phase2.helpers';

const serverDB: LobeChatDatabase = await getTestDB();
const ledger = new AicoUsageLedgerModel(serverDB);
const billingModel = new AicoBillingModel(serverDB);

const userId = 'panayar-ledger-user';
const subject: HoldSubject = { type: 'panayar', userId };

const panayarHoldParams = (overrides: Partial<PlaceHoldParams> = {}): PlaceHoldParams => ({
  billingSource: 'panayar',
  estInputTokens: 400,
  holdRawMicroUsd: 25_000,
  maxOpenHolds: 1,
  maxOutputTokens: 2048,
  modelId: 'glm-5.3-flash',
  modelMultiplierBp: 10_000,
  multiplierBp: 12_000,
  operation: 'chat',
  pricedModelId: 'glm-5.3-flash',
  subject,
  ttlSeconds: 900,
  ...overrides,
});

describe('AicoUsageLedgerModel · hidden Panayar wallet', () => {
  beforeEach(async () => {
    await serverDB.delete(panayarWallets);
    await cleanupAicoTables(serverDB);
    await seedUsers(serverDB, [{ email: 'panayar@example.com', id: userId }]);
  });

  afterEach(async () => {
    await serverDB.delete(panayarWallets);
    await cleanupAicoTables(serverDB);
  });

  it('provisions panayar_wallets idempotently without overwriting existing usage or inactive flag', async () => {
    const first = await ledger.ensurePanayarWallet({
      maxRequests: 20,
      rawCapacityMicroUsd: 100_000,
      userId,
    });
    expect(first.rawCapacityMicroUsd).toBe(100_000);
    expect(first.maxRequests).toBe(20);
    expect(first.isActive).toBe(true);

    await serverDB
      .update(panayarWallets)
      .set({ isActive: false, rawUsedMicroUsd: 40_000 })
      .where(eq(panayarWallets.userId, userId));

    const second = await ledger.ensurePanayarWallet({
      maxRequests: 99,
      rawCapacityMicroUsd: 999_000,
      userId,
    });
    expect(second.id).toBe(first.id);
    expect(second.isActive).toBe(false);
    expect(second.rawUsedMicroUsd).toBe(40_000);
    expect(second.rawCapacityMicroUsd).toBe(100_000);
  });

  it('places, settles, enforces single concurrency, and enforces micro-USD cap atomically', async () => {
    await ledger.ensurePanayarWallet({
      maxRequests: 20,
      rawCapacityMicroUsd: 50_000,
      userId,
    });

    const first = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 30_000 }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Concurrent second hold must be refused when maxOpenHolds = 1.
    const concurrent = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 10_000 }));
    expect(concurrent).toEqual({ ok: false, refusal: { reason: 'concurrency' } });

    const during = await ledger.getPanayarWallet(userId);
    expect(during?.openHolds).toBe(1);
    expect(during?.rawHeldMicroUsd).toBe(30_000);
    expect(during?.requestCount).toBe(1);

    // Settle for actual 12_000 raw micro-USD -> 38_000 remains.
    await ledger.settleHold(first.holdId, {
      chargedRawMicroUsd: 12_000,
      rawCostMicroUsd: 12_000,
      reason: 'usage',
      tokens: { completion: 100, prompt: 400, reasoning: 0, total: 500 },
    });

    const after = await ledger.getPanayarWallet(userId);
    expect(after?.openHolds).toBe(0);
    expect(after?.rawHeldMicroUsd).toBe(0);
    expect(after?.rawUsedMicroUsd).toBe(12_000);
    expect(after?.requestCount).toBe(1);

    // Next hold exceeding remaining 38_000 is refused with `funds`.
    const overCap = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 40_000 }));
    expect(overCap).toEqual({ ok: false, refusal: { available: 38_000, reason: 'funds' } });
  });

  it('enforces maxRequests and refunds the request slot on released_rejected', async () => {
    await ledger.ensurePanayarWallet({
      maxRequests: 2,
      rawCapacityMicroUsd: 500_000,
      userId,
    });

    // Request 1 succeeds and settles.
    const h1 = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 5000 }));
    expect(h1.ok).toBe(true);
    if (h1.ok) {
      await ledger.settleHold(h1.holdId, { chargedRawMicroUsd: 1000, reason: 'usage' });
    }

    // Request 2 fails upstream before billable work -> slot refunded!
    const h2 = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 5000 }));
    expect(h2.ok).toBe(true);
    if (h2.ok) {
      await ledger.settleHold(h2.holdId, { reason: 'released_rejected' });
    }
    expect((await ledger.getPanayarWallet(userId))?.requestCount).toBe(1);

    // Retry Request 2 succeeds and settles -> now at 2/2.
    const h2Retry = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 5000 }));
    expect(h2Retry.ok).toBe(true);
    if (h2Retry.ok) {
      await ledger.settleHold(h2Retry.holdId, { chargedRawMicroUsd: 1000, reason: 'usage' });
    }

    // Request 3 must be refused with request_limit even though micro-USD remains.
    const h3 = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 5000 }));
    expect(h3).toEqual({ ok: false, refusal: { reason: 'request_limit' } });
  });

  it('expires overdue panayar holds and hides panayar usage logs from user-facing wallet history', async () => {
    await ledger.ensurePanayarWallet({
      maxRequests: 10,
      rawCapacityMicroUsd: 100_000,
      userId,
    });

    const placed = await ledger.placeHold(panayarHoldParams({ holdRawMicroUsd: 20_000 }));
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;

    await serverDB
      .update(usageHolds)
      .set({ expiresAt: sql`now() - interval '10 minutes'` })
      .where(eq(usageHolds.id, placed.holdId));

    const expiredCount = await ledger.expireHolds({ limit: 10 });
    expect(expiredCount).toBe(1);

    const wallet = await ledger.getPanayarWallet(userId);
    expect(wallet?.openHolds).toBe(0);
    expect(wallet?.rawHeldMicroUsd).toBe(0);
    expect(wallet?.rawUsedMicroUsd).toBe(20_000);

    // Internal usage_logs row exists with billingSource = 'panayar' for platform accounting...
    const rawLogs = await serverDB
      .select()
      .from(usageLogs)
      .where(eq(usageLogs.userId, userId));
    expect(rawLogs).toHaveLength(1);
    expect(rawLogs[0].billingSource).toBe('panayar');

    // ...but user-facing wallet usage history MUST NOT expose it!
    const userFacingLogs = await billingModel.listUserUsage(userId, 50);
    expect(userFacingLogs).toHaveLength(0);
  });
});
