import { lambdaClient } from '@/libs/trpc/client';

const api = lambdaClient.organization;
export type ReportQuery = Parameters<typeof api.askOrgManager.mutate>[0]['query'];
export type ReportResult = Awaited<ReturnType<typeof api.getOrgReport.query>>;
export type ReportScope = Omit<ReportQuery, 'from' | 'to'>;
export type ManagerTool = NonNullable<Parameters<typeof api.askOrgManager.mutate>[0]['tool']>;
export type Schedule = Awaited<ReturnType<typeof api.getOrgReportPreferences.query>>;

export const orgReportingService = {
  ask: (input: Parameters<typeof api.chatWithOrgManager.mutate>[0]) =>
    api.chatWithOrgManager.mutate(input),
  askReport: (input: { query: ReportQuery; threadId?: string; tool: ManagerTool }) =>
    api.askOrgManager.mutate(input),
  forget: (input: Parameters<typeof api.deleteOrgManagerThread.mutate>[0]) =>
    api.deleteOrgManagerThread.mutate(input),
  history: (scope: ReportScope) => api.getOrgManagerHistory.query(scope),
  recommendations: (input: ReportScope & { cursor?: string; answerId?: string }) =>
    api.getOrgRecommendations.query(input),
  report: (input: ReportQuery & { answerId?: string }) => api.getOrgReport.query(input),
  schedule: (input: { orgId: string }) => api.getOrgReportPreferences.query(input),
  saveSchedule: (input: Schedule & { orgId: string }) => api.setOrgReportPreferences.mutate(input),
  async download(query: ReportQuery, revision: string, format: 'pdf' | 'xlsx') {
    const { data } = await api.exportOrgReport.mutate({ query, revision, format });
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const type =
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const href = URL.createObjectURL(new Blob([bytes], { type }));
    const link = document.createElement('a');
    link.href = href;
    link.download = 'usage-' + query.from + '-' + query.to + '.' + format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  },
};
