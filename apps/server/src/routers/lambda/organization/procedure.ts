import { TRPCError } from '@trpc/server';

import { OrganizationModel } from '@/database/models/organization';
import { authedProcedure } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';

export const orgProcedure = authedProcedure.use(serverDatabase).use(async ({ ctx, next }) => {
  return next({
    ctx: {
      organizationModel: new OrganizationModel(ctx.serverDB),
    },
  });
});

export const requireOrgManager = async (
  model: OrganizationModel,
  userId: string,
  orgId: string,
): Promise<'owner' | 'admin'> => {
  const isPlatform = await model.isPlatformAdmin(userId);
  if (isPlatform) return 'owner';

  const role = await model.getMemberRole(userId, orgId);
  if (role === 'owner' || role === 'admin') return role;

  throw new TRPCError({ code: 'FORBIDDEN', message: 'Not an organization manager' });
};
