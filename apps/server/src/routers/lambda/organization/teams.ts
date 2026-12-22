import { isCvcModelId } from '@lobechat/business-const';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { aicoEnv } from '@/envs/aico';
import { recordAicoSecurityEvent } from '@/server/services/aico/securityAudit';

import { orgProcedure, requireOrgManager } from './procedure';

export const teamProcedures = {
  listTeams: orgProcedure
    .input(z.object({ orgId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      await requireOrgManager(ctx.organizationModel, ctx.userId, input.orgId);
      const teams = await ctx.organizationModel.listTeams(input.orgId);
      const withModels = await Promise.all(
        teams.map(async (team) => ({
          ...team,
          canArchive: aicoEnv.AICO_ORG_TEAM_ARCHIVE && !team.isDefault,
          modelIds: await ctx.organizationModel.getTeamModelIds(team),
        })),
      );
      return withModels;
    }),

  createTeam: orgProcedure
    .input(
      z.object({
        name: z.string().min(1).max(80),
        orgId: z.string().min(1),
        slug: z.string().min(1).max(80).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgManager(ctx.organizationModel, ctx.userId, input.orgId);
      return ctx.organizationModel.createTeam(input);
    }),

  // Old servers would strip a destination and hard-delete. Use a distinct RPC.
  archiveTeam: orgProcedure
    .input(
      z.object({
        destinationTeamId: z.string().min(1),
        orgId: z.string().min(1),
        teamId: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgManager(ctx.organizationModel, ctx.userId, input.orgId);
      if (!aicoEnv.AICO_ORG_TEAM_ARCHIVE)
        throw new TRPCError({ code: 'FORBIDDEN', message: 'TEAM_ARCHIVE_DISABLED' });
      try {
        const deleted = await ctx.organizationModel.deleteTeam({
          ...input,
          actorUserId: ctx.userId,
        });
        if (!deleted) throw new TRPCError({ code: 'NOT_FOUND', message: 'Team not found' });
        return deleted;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'TEAM_ARCHIVE_FAILED',
        });
      }
    }),

  assignMemberToTeam: orgProcedure
    .input(
      z.object({
        orgId: z.string().min(1),
        orgMemberId: z.string().min(1),
        teamId: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgManager(ctx.organizationModel, ctx.userId, input.orgId);
      try {
        return await ctx.organizationModel.assignMemberToTeam({
          ...input,
          actorUserId: ctx.userId,
        });
      } catch {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'TEAM_ASSIGNMENT_FAILED',
        });
      }
    }),

  setTeamModels: orgProcedure
    .input(
      z.object({
        // Catalog-scale bulk ops (e.g. enable-all over ~500 models) go through
        // here in one replace call; per-request DoS ceiling stays sane.
        modelIds: z.array(z.string().trim().refine(isCvcModelId)).min(1).max(2000),
        orgId: z.string().min(1),
        teamId: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgManager(ctx.organizationModel, ctx.userId, input.orgId);
      try {
        return await ctx.organizationModel.setTeamModelAccess(input);
      } catch (error) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: error instanceof Error ? error.message : 'Failed to set models',
        });
      }
    }),

  /** One model on or off for a team, saved immediately like the site's model switches. */
  setTeamModelEnabled: orgProcedure
    .input(
      z.object({
        enabled: z.boolean(),
        modelId: z.string().min(1).max(256),
        orgId: z.string().min(1),
        teamId: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgManager(ctx.organizationModel, ctx.userId, input.orgId);
      if (input.enabled && !isCvcModelId(input.modelId)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unsupported team model' });
      }
      try {
        const result = await ctx.organizationModel.setTeamModelEnabled(input);
        await recordAicoSecurityEvent(ctx.serverDB, {
          action: 'org.teamModel.update',
          actorUserId: ctx.userId,
          ipAddress: ctx.clientIp,
          metadata: { enabled: input.enabled, modelId: input.modelId, teamId: input.teamId },
          organizationId: input.orgId,
          targetId: `${input.teamId}:${input.modelId}`,
          targetType: 'model_access_rules',
          userAgent: ctx.userAgent,
        });
        return result;
      } catch (error) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: error instanceof Error ? error.message : 'Failed to update team model',
        });
      }
    }),
};
