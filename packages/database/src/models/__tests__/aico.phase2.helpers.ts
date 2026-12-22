/**
 * Shared setup/cleanup for Aico Phase 2 adversarial tests.
 * Finding coverage: AICO-P1-* suite scaffolding.
 */
import {
  aicoKeyOutbox,
  aicoLedgerState,
  aicoUserPublicIds,
  memberBudgetCycles,
  memberBudgets,
  modelAccessRules,
  organizationInvites,
  organizationMembers,
  organizations,
  organizationTeamAdmins,
  organizationTeamMembers,
  orgAssistantAssignments,
  orgAssistants,
  orgAssistantSources,
  orgAssistantTurns,
  orgAuditLogs,
  orgBudgetRequests,
  orgEditPreviews,
  orgGrantEvents,
  orgManagerAnswers,
  orgManagerThreads,
  orgNotices,
  orgReportSchedules,
  orgTeamLimits,
  orgUsageClassifications,
  orgUsageEvents,
  orgUsageTurnLinks,
  platformAdmins,
  platformAdminSessions,
  platformAdminUsers,
  platformTrialConfig,
  trialAbuseBlocklist,
  usageHolds,
  usageLogs,
  userTrials,
  userWallets,
  walletTransactions,
} from '../../schemas/aicoOrganization';
import { users } from '../../schemas/user';
import type { LobeChatDatabase } from '../../type';

export const cleanupAicoTables = async (db: LobeChatDatabase) => {
  await db.delete(orgAssistantAssignments);
  await db.delete(orgAssistantSources);
  await db.delete(orgAssistantTurns);
  await db.delete(orgAssistants);
  await db.delete(orgManagerAnswers);
  await db.delete(orgManagerThreads);
  await db.delete(orgReportSchedules);
  await db.delete(orgUsageClassifications);
  await db.delete(orgUsageTurnLinks);
  await db.delete(orgGrantEvents);
  await db.delete(orgBudgetRequests);
  await db.delete(orgNotices);
  await db.delete(orgAuditLogs);
  await db.delete(orgEditPreviews);
  await db.delete(organizationTeamAdmins);
  await db.delete(orgTeamLimits);
  await db.delete(memberBudgetCycles);
  await db.delete(aicoKeyOutbox);
  await db.delete(orgUsageEvents);
  await db.delete(usageHolds);
  await db.delete(usageLogs);
  await db.delete(trialAbuseBlocklist);
  await db.delete(userTrials);
  await db.delete(platformTrialConfig);
  await db.delete(walletTransactions);
  await db.delete(platformAdminSessions);
  await db.delete(platformAdminUsers);
  await db.delete(memberBudgets);
  await db.delete(modelAccessRules);
  await db.delete(organizationTeamMembers);
  await db.delete(organizationInvites);
  await db.delete(organizationMembers);
  // Let the parent FK cascade clean up both active and protected archived teams.
  await db.delete(organizations);
  await db.delete(userWallets);
  await db.delete(platformAdmins);
  await db.delete(aicoUserPublicIds);
  await db.delete(users);
  // Single-row control table: restore the migration's default row.
  await db.delete(aicoLedgerState);
  await db.insert(aicoLedgerState).values({ id: 'default' });
};

export const seedUsers = async (
  db: LobeChatDatabase,
  rows: Array<{
    email: string;
    id: string;
    phone?: string | null;
    phoneNumberVerified?: boolean | null;
  }>,
) => {
  await db.insert(users).values(
    rows.map((r) => ({
      email: r.email,
      id: r.id,
      phone: r.phone ?? null,
      phoneNumberVerified: r.phoneNumberVerified ?? false,
    })),
  );
};

export const isServerDb = () => process.env.TEST_SERVER_DB === '1';
