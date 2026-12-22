import { NextResponse } from 'next/server';

import { getServerDB } from '@/database/core/db-adaptor';
import { assertCronAuth } from '@/server/services/aico/cronAuth';
import { runReportingJobs } from '@/server/services/aico/org/reportingJobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (req: Request) => {
  const denied = assertCronAuth(req);
  if (denied) return NextResponse.json({ error: denied.error }, { status: denied.status });
  return NextResponse.json(await runReportingJobs(await getServerDB()));
};
