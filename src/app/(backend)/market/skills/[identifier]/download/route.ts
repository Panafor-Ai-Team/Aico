import { getSkillZipResponse } from '@/server/services/market/skillZip';

type RouteContext = {
  params: Promise<{
    identifier: string;
  }>;
};

/**
 * GET /market/skills/[identifier]/download
 *
 * Serves the skill ZIP from the read-only catalog directory (`SKILL_ZIP_DIR`,
 * filled by `aico-skills/tools/fetch_zips.py`). Public like the upstream
 * endpoint it replaces; the store must not depend on market.lobehub.com at
 * runtime.
 */
export const GET = async (_req: Request, context: RouteContext) => {
  const { identifier } = await context.params;

  return getSkillZipResponse(identifier);
};
