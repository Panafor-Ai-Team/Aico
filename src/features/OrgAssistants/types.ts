import type { lambdaClient } from '@/libs/trpc/client';

type Api = typeof lambdaClient.organization;
export type Library = NonNullable<Awaited<ReturnType<Api['listOrgAssistantLibrary']['query']>>>;
export type Assistant = Library['assistants'][number];
export type Change = Parameters<Api['changeOrgAssistant']['mutate']>[0];
export type Settings = Extract<Change, { kind: 'create' }>['settings'];
export type Template = NonNullable<Settings['template']>;
export type Assigned = Awaited<
  ReturnType<Api['listMyAssignedAssistants']['query']>
>['assigned'][number];
export interface LibraryProps {
  library: Library;
  orgId: string;
  refresh: () => Promise<unknown>;
}

export const memberLabel = (member: Library['members'][number]) =>
  member.name || member.username || member.id;

export type AssistantAction = 'chat' | 'edit' | 'access' | 'duplicate' | 'transfer' | 'disable';
