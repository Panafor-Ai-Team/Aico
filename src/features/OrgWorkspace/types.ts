import type { lambdaClient } from '@/libs/trpc/client';

export type Workspace = NonNullable<
  Awaited<ReturnType<typeof lambdaClient.organization.workspace.query>>
>;
export type Team = Workspace['teams'][number];
export type Member = Workspace['members'][number];
export type QuotaRequest = Workspace['requests'][number];
export type Period = 'daily' | 'weekly' | 'monthly';

export interface WorkspaceProps {
  data: Workspace;
  orgId: string;
  orgName: string;
  refresh: () => Promise<void>;
}
