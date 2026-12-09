import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { wsCompatProcedure } from '@/business/server/trpc-middlewares/workspaceAuth';
import { router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { PanabotConnectors } from '@/server/services/connector/panabot';
import {
  configureHook,
  endpointId,
  hookConfig,
  hookProvider,
  pollHooks,
} from '@/server/services/connector/panabotHooks';

const panabotConnectorProcedure = wsCompatProcedure.use(serverDatabase);
const panabotOrganizationId = z.string().min(1).max(255).nullable();

export const panabotConnectorRouter = router({
  callForPanabot: panabotConnectorProcedure
    .input(
      z.object({
        approved: z.boolean().optional(),
        args: z
          .record(z.string(), z.unknown())
          .refine((args) => JSON.stringify(args).length <= 16_000),
        organizationId: panabotOrganizationId,
        toolId: z.string().uuid(),
      }),
    )
    .mutation(({ ctx, input }) => new PanabotConnectors(ctx.serverDB, ctx.userId).call(input)),

  configurePanabotEvents: panabotConnectorProcedure
    .input(
      z.object({
        config: hookConfig.nullable(),
        installation: z.string().uuid(),
        organizationId: panabotOrganizationId,
        provider: hookProvider,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await new PanabotConnectors(ctx.serverDB, ctx.userId).workspace(input.organizationId);
      if (input.config && input.provider !== input.config.provider) {
        throw new TRPCError({ code: 'BAD_REQUEST' });
      }
      const id = endpointId(ctx.userId, input.organizationId, input.installation, input.provider);
      await configureHook(id, input.config ?? undefined);
      return { id };
    }),

  listConnectedForPanabot: panabotConnectorProcedure
    .input(z.object({ organizationId: panabotOrganizationId }))
    .query(({ ctx, input }) =>
      new PanabotConnectors(ctx.serverDB, ctx.userId).listConnected(input.organizationId),
    ),

  pollPanabotEvents: panabotConnectorProcedure
    .input(
      z.object({
        ack: z.array(z.string().min(1).max(100)).max(100),
        installation: z.string().uuid(),
        organizationId: panabotOrganizationId,
        provider: hookProvider,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await new PanabotConnectors(ctx.serverDB, ctx.userId).workspace(input.organizationId);
      return pollHooks(
        endpointId(ctx.userId, input.organizationId, input.installation, input.provider),
        input.ack,
      );
    }),

  searchForPanabot: panabotConnectorProcedure
    .input(z.object({ organizationId: panabotOrganizationId, query: z.string().max(200) }))
    .query(({ ctx, input }) =>
      new PanabotConnectors(ctx.serverDB, ctx.userId).search(input.organizationId, input.query),
    ),
});
