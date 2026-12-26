import { BRANDING_NAME, DEFAULT_PROVIDER } from '@lobechat/business-const';
import { TRPCError } from '@trpc/server';
import debug from 'debug';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { AicoBillingModel } from '@/database/models/aicoBilling';
import { OrganizationModel } from '@/database/models/organization';
import { users } from '@/database/schemas';
import {
  cycleRemainingMicroUsd,
  hasValidManagedKeyId,
  microUsdToDecimalString,
  remainingTomanFromBalance,
} from '@/database/utils/aicoMoney';
import { aicoEnv } from '@/envs/aico';
import { authedProcedure, router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { getTomanPerUsd } from '@/server/services/aico/fxService';
import { isSharedInferenceKey } from '@/server/services/aico/ledger/config';
import { isPanayarSubsidyAvailableForUser } from '@/server/services/aico/panayarWallet';
import {
  cvcTokensPerUsd,
  piFromBilledMicro,
  piFromDepositMicro,
  piFromRawMicro,
  piPerUsdAtMultiplier,
} from '@/server/services/aico/piToken';
import { isManagedKeyCapacityError } from '@/server/services/managedProvider/cheapvibecode';
import { AicoOpenRouterKeyService } from '@/server/services/openrouter/keyService';

const log = debug('lobe-server:aicoBilling');

const billingProcedure = authedProcedure.use(serverDatabase).use(async ({ ctx, next }) => {
  return next({
    ctx: {
      billingModel: new AicoBillingModel(ctx.serverDB),
      keyService: new AicoOpenRouterKeyService(ctx.serverDB),
      organizationModel: new OrganizationModel(ctx.serverDB),
    },
  });
});

const isProduction = () => process.env.NODE_ENV === 'production';

/**
 * Trial is disabled in production (a product decision; the atomic request quota,
 * AICO-P1-010, has shipped), and stays disabled elsewhere unless both the env flag and the platform config opt in.
 * Missing/unset config defaults to disabled.
 */
const assertTrialAllowed = async (billingModel: AicoBillingModel): Promise<void> => {
  if (isProduction()) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'TRIAL_DISABLED_IN_PRODUCTION' });
  }
  if (!aicoEnv.AICO_ALLOW_TRIAL) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'TRIAL_DISABLED' });
  }
  const config = await billingModel.getTrialConfig();
  if (!config.enabled) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'TRIAL_DISABLED' });
  }
};

/** FX rates arrive as floats from the live feed; period math needs an integer rate. */
const toIntegerFxRate = (rate: number): number => {
  const rounded = Math.round(rate);
  if (!Number.isFinite(rounded) || rounded <= 0) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'INVALID_FX_RATE' });
  }
  return rounded;
};

export const aicoBillingRouter = router({
  getFxRate: billingProcedure.query(async ({ ctx }) => {
    const [config, multiplierBp] = await Promise.all([
      ctx.billingModel.getFxConfig(),
      ctx.billingModel.getUsageMultiplierBp(),
    ]);
    const { rate, source } = await getTomanPerUsd(config.tomanPerUsd);
    const tomanPerUsd = toIntegerFxRate(rate);
    const cvcPerUsd = cvcTokensPerUsd();
    const piPerUsd = piPerUsdAtMultiplier(multiplierBp);
    return {
      cvcTokensPerUsd: cvcPerUsd,
      multiplierBp,
      piPerUsd,
      source,
      tomanPerUsd,
    };
  }),

  getMyWallet: billingProcedure.query(async ({ ctx }) => {
    const [wallet, publicCode, multiplierBp] = await Promise.all([
      ctx.billingModel.getOrCreateUserWallet(ctx.userId),
      ctx.organizationModel.ensureUserPublicCode(ctx.userId),
      ctx.billingModel.getUsageMultiplierBp(),
    ]);
    const balanceMicroUsd = Number(wallet.balanceMicroUsd ?? 0);
    const rawCapacityMicroUsd = Number(wallet.rawCapacityMicroUsd ?? 0);
    return {
      // Money is always a string: micro-USD integers and 6-decimal USD, never a float.
      balanceMicroUsd: String(balanceMicroUsd),
      balanceToman: String(wallet.balanceToman ?? 0),
      balanceUsd: microUsdToDecimalString(balanceMicroUsd),
      // Under the shared inference key no subject needs its own key.
      hasManagedKey: isSharedInferenceKey() || hasValidManagedKeyId(wallet.openrouterKeyId),
      isActive: wallet.isActive,
      paidInPi: String(piFromRawMicro(rawCapacityMicroUsd)),
      preferredBillingSource: wallet.preferredBillingSource as 'personal' | 'organization',
      preferredOrganizationId: wallet.preferredOrganizationId,
      publicCode,
      rawCapacityMicroUsd: String(rawCapacityMicroUsd),
      // Yield preview for top-up copy ($1 → N π at current multiplier).
      topupPiPerUsd: piPerUsdAtMultiplier(multiplierBp),
      // Never expose key material
    };
  }),

  /**
   * Personal wallet + each org membership budget as separate spendable sources.
   * Credits never pool — each source has its own remaining balance and managed key.
   * Personal remaining prefers OpenRouter `limit_remaining`; org remaining syncs
   * settled usage from OpenRouter when a managed key exists.
   *
   * Pass `syncLive: false` for latency-sensitive allow-gates (chat send): skip
   * upstream remaining/sync and key repair. Wallet UI keeps the default live path.
   * Server `placeHold` / managed policy remain the authoritative funds check.
   */
  getMyBillingSources: billingProcedure
    .input(z.object({ syncLive: z.boolean().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const syncLive = input?.syncLive ?? true;
      const routeStart = Date.now();
      const [wallet, orgs, trialConfig, trialRow, trialActiveRaw, multiplierBp] = await Promise.all(
        [
          ctx.billingModel.getOrCreateUserWallet(ctx.userId),
          ctx.organizationModel.listForUser(ctx.userId),
          ctx.billingModel.getTrialConfig(),
          ctx.billingModel.getUserTrial(ctx.userId),
          ctx.billingModel.isTrialActive(ctx.userId),
          ctx.billingModel.getUsageMultiplierBp(),
        ],
      );
      log(
        '[PERF] getMyBillingSources initial took=%dms orgs=%d syncLive=%s',
        Date.now() - routeStart,
        orgs.length,
        syncLive,
      );

      // Same gate as getMyTrial / managed policy — never advertise a trial chat cannot use.
      const trialEnabled = !isProduction() && aicoEnv.AICO_ALLOW_TRIAL && trialConfig.enabled;
      const trialActive = trialEnabled && trialActiveRaw;
      const trialAvailable = trialEnabled && !trialRow;

      const keyService = ctx.keyService;
      // FIN-018: `getUserRemaining` already degrades honestly and holds the last
      // settled usage. This catch is only for a failure in that path itself —
      // which must still be logged and reported as unknown, never as an unspent
      // wallet.
      const personalStart = Date.now();
      const personalReading = await keyService
        .getUserRemaining(ctx.userId, { live: syncLive, persist: syncLive })
        .catch((error) => {
          console.warn('[aicoBilling] personal remaining lookup failed', {
            error,
            userId: ctx.userId,
          });
          const settled = Math.max(0, Number(wallet.settledUsageMicroUsd ?? 0));
          return {
            remainingMicroUsd: Math.max(0, Number(wallet.balanceMicroUsd ?? 0) - settled),
            usageKnown: false,
          };
        });
      log(
        '[PERF] getMyBillingSources personal took=%dms syncLive=%s',
        Date.now() - personalStart,
        syncLive,
      );
      const personalRemaining = personalReading.remainingMicroUsd;
      const personalRemainingPi = piFromBilledMicro({
        balanceMicroUsd: wallet.balanceMicroUsd,
        billedMicroUsd: personalRemaining,
        fallbackBp: multiplierBp,
        rawCapacityMicroUsd: wallet.rawCapacityMicroUsd,
      });

      // N12: the org source repairs a funded budget that has no key (below); the
      // personal source did not, so a funded wallet whose key failed to mint was
      // blocked client-side and the server-side repair was never reached.
      let personalKeyId = wallet.openrouterKeyId;
      if (
        syncLive &&
        !isSharedInferenceKey() &&
        wallet.isActive &&
        personalRemaining > 0 &&
        !hasValidManagedKeyId(personalKeyId)
      ) {
        await keyService.ensureUserKey(ctx.userId).catch((error) => {
          console.warn('[aicoBilling] lazy personal key repair failed', {
            error,
            userId: ctx.userId,
          });
          return null;
        });
        personalKeyId = (await ctx.billingModel.getUserWallet(ctx.userId))?.openrouterKeyId ?? null;
      }

      const personal = {
        hasManagedKey: isSharedInferenceKey() || hasValidManagedKeyId(personalKeyId),
        isActive: Boolean(wallet.isActive),
        remainingMicroUsd: String(personalRemaining),
        remainingPi: String(personalRemainingPi),
        // FIN-016: the toman card had no `remaining` counterpart at any layer, so
        // the primary currency for the fa-IR user base could never move.
        remainingToman: String(
          remainingTomanFromBalance({
            balanceMicroUsd: wallet.balanceMicroUsd,
            balanceToman: wallet.balanceToman,
            remainingMicroUsd: personalRemaining,
          }),
        ),
        remainingUsd: microUsdToDecimalString(personalRemaining),
        source: 'personal' as const,
        /** False when `remaining*` is a held fallback rather than a live reading. */
        usageKnown: personalReading.usageKnown,
      };

      const orgStart = Date.now();
      const organizationSources = (
        await Promise.all(
          orgs.map(async (org) => {
            const me = await ctx.organizationModel.getMemberByUser({
              orgId: org.id,
              userId: ctx.userId,
            });
            if (!me) return null;

            let budget = await ctx.organizationModel.getMemberBudget(me.id);
            const sharedKey = isSharedInferenceKey();
            // Open ledger holds are committed to in-flight calls; always 0 with the ledger off.
            const orgRemaining = () =>
              Math.max(
                0,
                cycleRemainingMicroUsd(budget ?? {}) -
                  Math.max(0, Number(budget?.heldMicroUsd ?? 0)),
              );

            if (syncLive && !sharedKey && budget && hasValidManagedKeyId(budget.openrouterKeyId)) {
              await keyService.syncMemberCycleUsage(me.id).catch(() => null);
              budget = await ctx.organizationModel.getMemberBudget(me.id);
            }

            const renewalStatus = budget?.renewalStatus ?? null;
            const renewalBlocked =
              renewalStatus === 'renewal_pending' || renewalStatus === 'renewal_failed';

            let remainingMicroUsd = orgRemaining();
            // Surfaced so the wallet can say *why* a funded budget has no key
            // instead of the eternal "key will be created" pending state.
            let keyProvisionError: 'PROVIDER_CAPACITY' | 'PROVIDER_UNAVAILABLE' | null = null;

            if (
              syncLive &&
              !sharedKey &&
              budget?.isActive &&
              !renewalBlocked &&
              remainingMicroUsd > 0 &&
              !hasValidManagedKeyId(budget.openrouterKeyId)
            ) {
              await keyService.ensureMemberKey(me.id).catch((error) => {
                console.warn('[aicoBilling] lazy member key repair failed', {
                  orgId: org.id,
                  orgMemberId: me.id,
                  error,
                });
                keyProvisionError = isManagedKeyCapacityError(error)
                  ? 'PROVIDER_CAPACITY'
                  : 'PROVIDER_UNAVAILABLE';
                return null;
              });
              budget = await ctx.organizationModel.getMemberBudget(me.id);
              remainingMicroUsd = orgRemaining();
            }

            const checkpointBp = Number(budget?.checkpointMultiplierBp ?? multiplierBp);
            // `authorize` refuses an inactive or renewal-blocked budget, so its
            // cycle figure is not spendable. Showing it made the chat box
            // advertise credit that every send then rejected.
            if (!budget?.isActive || renewalBlocked) remainingMicroUsd = 0;

            return {
              budgetAllocated: Boolean(budget),
              hasManagedKey: sharedKey || hasValidManagedKeyId(budget?.openrouterKeyId),
              isActive: Boolean(budget?.isActive),
              keyProvisionError,
              organizationId: org.id,
              organizationName: org.name,
              remainingMicroUsd: String(remainingMicroUsd),
              remainingPi: String(
                piFromBilledMicro({
                  billedMicroUsd: remainingMicroUsd,
                  multiplierBp: checkpointBp,
                }),
              ),
              remainingUsd: microUsdToDecimalString(remainingMicroUsd),
              renewalBlocked,
              source: 'organization' as const,
            };
          }),
        )
      ).filter(Boolean) as Array<{
        budgetAllocated: boolean;
        hasManagedKey: boolean;
        isActive: boolean;
        keyProvisionError: 'PROVIDER_CAPACITY' | 'PROVIDER_UNAVAILABLE' | null;
        organizationId: string;
        organizationName: string;
        remainingMicroUsd: string;
        remainingPi: string;
        remainingUsd: string;
        renewalBlocked: boolean;
        source: 'organization';
      }>;

      const hasUserSpendableCredit =
        (personal.isActive && personal.hasManagedKey && personalRemaining > 0) ||
        trialActive ||
        organizationSources.some(
          (src) =>
            src.isActive &&
            src.budgetAllocated &&
            !src.renewalBlocked &&
            src.hasManagedKey &&
            Number(src.remainingMicroUsd ?? 0) > 0,
        );

      // Opaque boolean only — never expose hidden Panayar wallet existence or balance in `sources[]`.
      const panayarSubsidyAvailable = await isPanayarSubsidyAvailableForUser(
        ctx.serverDB,
        ctx.userId,
        {
          hasUserSpendableCredit,
          personalWalletActive: Boolean(wallet.isActive),
        },
      ).catch(() => false);

      log(
        '[PERF] getMyBillingSources orgs took=%dms count=%d syncLive=%s total=%dms',
        Date.now() - orgStart,
        orgs.length,
        syncLive,
        Date.now() - routeStart,
      );
      return {
        // Lets the picker convert catalog prices back to CVC's published multiplier
        // at the same rate the catalog was derived with.
        cvcTokensPerUsd: cvcTokensPerUsd(),
        panayarSubsidyAvailable,
        preferredBillingSource: wallet.preferredBillingSource as 'personal' | 'organization',
        preferredOrganizationId: wallet.preferredOrganizationId,
        sources: [personal, ...organizationSources],
        trialActive,
        trialAvailable,
      };
    }),

  getMyPublicCode: billingProcedure.query(async ({ ctx }) => {
    return { publicCode: await ctx.organizationModel.ensureUserPublicCode(ctx.userId) };
  }),

  getMyUsage: billingProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const rows = await ctx.billingModel.listUserUsage(ctx.userId, input?.limit ?? 50);
      return rows.map((row) => ({
        completionTokens: row.completionTokens,
        // N10: a shadow call with no usage figure is logged at its hold, an upper
        // bound that nothing was charged for. Show what was metered (0) and say so.
        costEstimated: !row.costMeasured,
        costMicroUsd: String(row.costMeasured ? row.costMicroUsd : 0),
        costUsd: microUsdToDecimalString(row.costMeasured ? row.costMicroUsd : 0),
        createdAt: row.createdAt,
        id: row.id,
        modelId: row.modelId,
        promptTokens: row.promptTokens,
        settlementStatus: row.settlementStatus,
        totalTokens: row.totalTokens,
      }));
    }),

  getMyTransactions: billingProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const [rows, multiplierBp] = await Promise.all([
        ctx.billingModel.listUserTransactions(ctx.userId, input?.limit ?? 50),
        ctx.billingModel.getUsageMultiplierBp(),
      ]);
      return rows.map((row) => {
        const amountMicro = Number(row.amountMicroUsd ?? 0);
        // Credits use the multiplier stamped at payment when present; else live rate.
        const metaBp = Number((row.metadata as { multiplierBp?: number } | null)?.multiplierBp);
        const bp = Number.isFinite(metaBp) && metaBp > 0 ? metaBp : multiplierBp;
        const absPi = piFromDepositMicro(Math.abs(amountMicro), bp);
        return {
          amountMicroUsd: String(row.amountMicroUsd),
          amountPi: String(amountMicro < 0 ? -absPi : absPi),
          amountToman: String(row.amountToman),
          amountUsd: microUsdToDecimalString(row.amountMicroUsd),
          createdAt: row.createdAt,
          description: row.description,
          id: row.id,
          type: row.type,
        };
      });
    }),

  /**
   * UX-only: remembers which wallet the SPA pre-selects. Every managed request
   * still carries an explicit billing context that is authorized server-side.
   */
  setBillingPreference: billingProcedure
    .input(
      z.object({
        organizationId: z.string().min(1).optional(),
        source: z.enum(['personal', 'organization']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.source === 'organization') {
        if (!input.organizationId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'ORGANIZATION_ID_REQUIRED' });
        }
        const role = await ctx.organizationModel.getMemberRole(ctx.userId, input.organizationId);
        if (!role) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'ORG_MEMBERSHIP_REQUIRED' });
        }
      }

      const wallet = await ctx.billingModel.setBillingPreference({
        organizationId: input.organizationId,
        source: input.source,
        userId: ctx.userId,
      });

      return {
        preferredBillingSource: wallet.preferredBillingSource as 'personal' | 'organization',
        preferredOrganizationId: wallet.preferredOrganizationId,
      };
    }),

  getMyTrial: billingProcedure.query(async ({ ctx }) => {
    const [trial, config, active] = await Promise.all([
      ctx.billingModel.getUserTrial(ctx.userId),
      ctx.billingModel.getTrialConfig(),
      ctx.billingModel.isTrialActive(ctx.userId),
    ]);

    // Production (and any environment without the explicit flags) must not
    // advertise a Trial the chat path would refuse to execute.
    const enabled = !isProduction() && aicoEnv.AICO_ALLOW_TRIAL && config.enabled;

    return {
      active: enabled && active,
      config: {
        allowedModelIds: JSON.parse(config.allowedModelIds || '[]') as string[],
        durationDays: config.durationDays,
        enabled,
        maxRequests: config.maxRequests,
        trialBudgetMicroUsd: String(config.trialBudgetMicroUsd),
        trialBudgetUsd: microUsdToDecimalString(config.trialBudgetMicroUsd),
      },
      trial:
        enabled && trial
          ? {
              expiresAt: trial.expiresAt.toISOString(),
              requestCount: trial.requestCount,
              startedAt: trial.startedAt.toISOString(),
              status: trial.status,
            }
          : null,
    };
  }),

  activateTrial: billingProcedure.mutation(async ({ ctx }) => {
    await assertTrialAllowed(ctx.billingModel);

    const user = await ctx.serverDB.query.users.findFirst({
      where: eq(users.id, ctx.userId),
    });
    if (!user?.phone || !user.phoneNumberVerified) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'PHONE_VERIFICATION_REQUIRED',
      });
    }

    try {
      const trial = await ctx.billingModel.activateTrial({
        phone: user.phone,
        userId: ctx.userId,
      });

      const config = await ctx.billingModel.getTrialConfig();
      try {
        await ctx.keyService.ensureTrialKey(ctx.userId, Number(config.trialBudgetMicroUsd));
      } catch (error) {
        // Trial row already exists — the managed policy fails closed at chat time
        // when no key was provisioned, so don't roll back activation here.
        console.error('[aicoBilling] failed to provision trial OpenRouter key', error);
      }

      return {
        expiresAt: trial.expiresAt.toISOString(),
        startedAt: trial.startedAt.toISOString(),
        status: trial.status,
      };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      const message = error instanceof Error ? error.message : 'TRIAL_FAILED';
      throw new TRPCError({
        code:
          message === 'TRIAL_DISABLED'
            ? 'FORBIDDEN'
            : message.startsWith('TRIAL_')
              ? 'BAD_REQUEST'
              : 'INTERNAL_SERVER_ERROR',
        message,
      });
    }
  }),

  /**
   * Provider surface hint — never returns keys.
   * Aico is always white-label managed OpenRouter for every signed-in user:
   * they top up / get org credit / activate trial, and we provision limited
   * keys server-side. The SPA must never show the multi-provider catalog.
   */
  getManagedProviderStatus: billingProcedure.query(async ({ ctx }) => {
    const [wallet, trialActive, orgs] = await Promise.all([
      ctx.billingModel.getUserWallet(ctx.userId),
      !isProduction() && aicoEnv.AICO_ALLOW_TRIAL
        ? ctx.billingModel
            .getTrialConfig()
            .then((config) => config.enabled && ctx.billingModel.isTrialActive(ctx.userId))
        : false,
      ctx.organizationModel.listForUser(ctx.userId),
    ]);

    const hasOrgCredit = (
      await Promise.all(
        orgs.map(async (org) => {
          const me = await ctx.organizationModel.getMemberByUser({
            orgId: org.id,
            userId: ctx.userId,
          });
          if (!me) return false;
          const budget = await ctx.organizationModel.getMemberBudget(me.id);
          const held = Math.max(0, Number(budget?.heldMicroUsd ?? 0));
          return Boolean(
            budget?.isActive &&
            budget.renewalStatus !== 'renewal_pending' &&
            budget.renewalStatus !== 'renewal_failed' &&
            cycleRemainingMicroUsd(budget) - held > 0,
          );
        }),
      )
    ).some(Boolean);

    // Keyless wallets are normal under the shared key, so read the ledger instead.
    // Held reading only: this is a UI hint riding the mount-time batch — a live
    // gateway roundtrip here holds every co-batched query (including billing
    // sources) hostage and freezes the chat input. Held errs toward showing
    // credit; server placeHold remains the authoritative funds check.
    const hasPersonalCredit = isSharedInferenceKey()
      ? Boolean(wallet?.isActive) &&
        (
          await ctx.keyService
            .getUserRemaining(ctx.userId, { live: false, persist: false })
            .catch(() => ({ remainingMicroUsd: 0 }))
        ).remainingMicroUsd > 0
      : Boolean(wallet?.isActive && hasValidManagedKeyId(wallet.openrouterKeyId));

    return {
      brandName: BRANDING_NAME,
      hasCredit: hasPersonalCredit || trialActive || hasOrgCredit,
      managed: true,
      providerId: 'aico',
      runtimeProviderId: DEFAULT_PROVIDER,
    };
  }),
});

export type AicoBillingRouter = typeof aicoBillingRouter;
