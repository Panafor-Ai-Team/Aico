// Profiles from https://github.com/msitarzewski/agency-agents/tree/dca2ec4dfad654e7e0b355786aa79566ecdeb7d1
// Keep them separate from the virtual agents. Users own and edit their copies.
import { apiPlatformEngineer } from './api-platform-engineer';
import { codeReviewer } from './code-reviewer';
import { databaseOptimizer } from './database-optimizer';
import { frontendDeveloper } from './frontend-developer';
import { seniorDeveloper } from './senior-developer';
import { softwareArchitect } from './software-architect';
import { trendResearcher } from './trend-researcher';

// Immutable v1 copies, used only to recognize untouched installations.
export const legacyStarterAgents = [
  databaseOptimizer,
  frontendDeveloper,
  apiPlatformEngineer,
  seniorDeveloper,
  softwareArchitect,
  trendResearcher,
  codeReviewer,
];
