// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

import { GET } from './route';

const jobs = vi.hoisted(() => vi.fn(async () => ({ classified: 1, delivered: 2, expired: 3 })));
vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: async () => ({}) }));
vi.mock('@/server/services/aico/org/reportingJobs', () => ({ runReportingJobs: jobs }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('runs the reporting worker only with valid cron authorization', async () => {
  const url = 'http://localhost/api/aico/cron/org-reporting';
  vi.stubEnv('CRON_SECRET', undefined);
  expect((await GET(new Request(url))).status).toBe(503);
  const secret = crypto.randomUUID();
  vi.stubEnv('CRON_SECRET', secret);
  expect((await GET(new Request(url))).status).toBe(401);
  expect(jobs).not.toHaveBeenCalled();
  const response = await GET(new Request(url, { headers: { authorization: 'Bearer ' + secret } }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ classified: 1, delivered: 2, expired: 3 });
  expect(jobs).toHaveBeenCalledTimes(1);
});
