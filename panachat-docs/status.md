# وضعیت پاناچت

## Active Handoff — 2026-12-26 (`PANACHAT-310` · Conversational Panayar Onboarding & Workspace Coachmark)

- **Active Task & Sub-step:** `PANACHAT-310` / `D-008` — Redesigned classic onboarding flow (`FullName → Interests → Panayar`) + Program UI Language step + real Panayar Inbox history persistence + right-sidebar RTL coachmark + real Marketplace/Skills/Composio recommendations on branch `feat/panayar-onboarding-step` (rebased onto `canary` at `33f2907460`, PR #1030, Issue #1029) — `در حال انجام` (CI re-run pending push; hidden 3rd Panayar wallet queued next in stacked PR).
- **Done vs. Verified:**
  - Fixed empty-input RTL direction (`getTextDirectionFromFirstStrong(value) ?? resolveAppDirection(i18n.language)` + `textAlign: 'start'`) in `InterestsStep` (`InterestsStep.tsx`, `InterestsStep.style.ts`, `InterestsStep.test.tsx`) and `PanayarStep` (`PanayarStep/index.tsx`, `PanayarStep/style.ts`, `PanayarStep/index.test.tsx`).
  - Converted Step 2 (`src/features/Onboarding/steps/ResponseLanguageStep.tsx`, `ResponseLanguageStep.test.tsx`) to **Program / App UI Language** using `visibleLocaleOptions` (`fa-IR`, `en-US`, `fr-FR`) with immediate live `useGlobalStore.switchLocale` + `preloadLang`, while persisting `responseLanguage: ''` on Next to satisfy `commonStepsCompleted`.
  - Streamlined Classic onboarding (`packages/types/src/user/onboarding.ts`, `src/features/Onboarding/Classic/{index,legacyStep}.{ts,tsx}`) to `CLASSIC_ONBOARDING_MAX_STEP = 3` (`FullName → Interests → Panayar`), remapping legacy steps `> 3` onto `PanayarStep`.
  - Built conversational `PanayarStep` (`src/features/Onboarding/steps/PanayarStep/`):
    - Persists the onboarding conversation into the user's real Inbox (`پانایار`) agent as a real Topic + ordered Messages (`persistConversation.ts`, `persistConversation.test.ts`), initializing the builtin inbox agent lazily when needed so clicking **پانایار** in the sidebar opens directly into the past onboarding chat.
    - Strictly real recommendations (`recommendations.ts`, `PanayarPromptCard.tsx`): real Marketplace Agents via `interestsToCategoryHints` + `installMarketplaceAgents` + `refreshAgentList`, real workspace/builtin Skills toggled via `toggleInboxAgentDefaultPlugin`, and real Composio Connections via `COMPOSIO_APP_TYPES` + `useComposioOAuth` + `useComposioServerActions` (hidden when `enableComposio` is off).
  - Fixed right-sidebar RTL Panayar anchor & arrow placement (`src/features/HomeSidebar/Body/Agent/List/AgentItem/index.tsx`, `InboxItem.tsx`, `src/features/Home/PanayarCoachmark/index.tsx`, `index.test.tsx`):
    - Attached `data-panayar-target="sidebar-panayar"` on signed-in `AgentItem` (`slug === INBOX_SESSION_ID`) and linked directly to `AGENT_CHAT_TOPIC_URL(inboxId, inboxTopicId, false)` via one-shot `panayar-onboarding-topic-id-v1`.
    - Added `ResizeObserver` + `MutationObserver` + right/left sidebar detection so RTL renders the callout card beside the right sidebar with a right-pointing arrow (`→`) straight into the circled `پانایار` row plus a direct **Open Panayar** button.
  - Synced all `interests.sentence*`, `responseLanguage.app*`, and `panayar.*` i18n keys across `packages/locales/src/default/onboarding.ts` and `locales/{en-US,fa-IR,fr-FR,zh-CN}/onboarding.json` and dropped unused placeholder recommendation keys.
  - **Verified locally:** `lobe-design/scripts/lint-lobe.mjs` (`0 FAIL, 0 WARN` across 8 modified UI/style files), static i18n key parity (`72` static `t()` keys across 4 JSON locales, `0 missing`, all 16 files `<= 1200` lines).
  - **CI / Runtime:** Prior commit `af1e21440e` passed GitHub Actions **Type Check**, **Aico Tests**, and **PR Preview**; pushing updated commits for fresh CI verification (local `vitest` / `tsrs` unavailable on this Windows host without `node_modules`/`bun`).
- **Exact Next Step:** Confirm green **Type Check** and **Aico Tests** on PR #1030, then implement the hidden capped 3rd Panayar fallback wallet (`panayar_wallets` migration + `AicoUsageLedgerModel` + `AicoManagedPolicy` + invisible client gate) on stacked branch `feat/panayar-hidden-wallet`.

## Active Handoff — 2026-12-26 (`PANACHAT-295`)

- **Active Task & Sub-step** — PANACHAT-295 · AI Manager · In Progress
- **Baseline** — fix/panachat-295-manager-questions from canary 284a53f596 after #1027 merged.
- **Changed** — Default managed chat on. Hide both text inputs without chat. Route explicit presets to askOrgManager and typed questions to chatWithOrgManager only. Remove the misleading date prompt. Block model calls when the ledger is paused.
- **Verification** — Local bun run check --lint --test --type passed 91 tests with clean types and lint. One file had no linter. A temporary UI harness reproduced the disabled input and preset routing failures. All three cases passed after the fix. scripts/panachat-org-workspace.test.sh passed on both slots with and without the Panaken overlay.
- **Red Zone** — Organization billing and tenant isolation. The previous review verified the legacy payer boundary in #1027. Independent review approved e8fa898ab2. Release remains on hold for staging and owner acceptance.
- **Next** — Verify authorized DeepSeek and MiniMax usage, settlement, revoked access and confirmed actions on isolated staging. Explicit chat disablement still wins. No live calls or deployment.
- **Previous panel** — Horizontal tabs and token artwork landed in #1025. The earlier verification covered 134 tests and fixture navigation at 390, 768 and 1280 px in both directions.
- **Previous organization work:**
- **Done vs. Verified:**
  - Constrained stretched forms, search inputs, date fields, selects, and `Switch` controls across `OrgWorkspace`, `OrgReporting`, `OrgAssistants`, and `OrgAdmin/MemberBudgetField`, and fixed RTL right-alignment for `dir="ltr"` inputs and placeholders.
  - Added Finance badge visibility on the `requests` tab and clear-on-open seen tracking (`OrgSeenProvider` in `seen.tsx`), full left-aligned LTR Org ID display and removal of the bottom `/wallet` link in `Sidebar.tsx`, top-header `NotificationBell` Popover (`Notifications.tsx`), redesigned 4-card Overview KPI grid, and updated `readWorkspace` (`packages/database/src/models/organization/workspace.ts`) so active seeded `org_assistants` mark `hasConfiguredAssistant` complete and auto-close setup.
  - Aligned `OrgWorkspace` and `OrgReporting` components with the reference design (`Controls.tsx`, `Overview.tsx`, `ReportView.tsx`, `Teams.tsx`, `Requests.tsx`, `MemberEdit.tsx`, `Finance.tsx`, `statement.ts`, `Members.tsx`, `Invitations.tsx`, `Settings.tsx`, `OrgRecommendations.tsx`) and added 9 `workspace.*` keys across `en-US`, `fa-IR`, `fr-FR`, and `zh-CN`.
  - Fixed production `ORG_ZONE_REQUIRED` failure affecting all pre-existing organizations (`reporting_time_zone` / `reporting_time_zone_version` were `NULL` because `20261221123802_org_archive_compatibility` added nullable columns without defaults or backfill):
    - Added column defaults (`'Asia/Tehran'`, `1`) in `packages/database/src/schemas/aico/organizations.ts` and generated idempotent Aico migration `packages/database/migrations-aico/20261224151935_backfill_org_reporting_zone.sql` to set defaults and backfill existing `NULL` orgs via `COALESCE` without data loss.
    - Added safe active-org fallback (`'Asia/Tehran'`, `1`) in `authorizeReport` (`apps/server/src/services/aico/org/orgReportingService.ts`) and `readAuthorization` (`packages/database/src/models/organization/attribution.ts`).
    - Made `privacyNoticeVersion` optional in `updateWorkspaceSettings` (`apps/server/src/routers/lambda/organization/workspace.ts`) and `Settings.tsx` so orgs without a notice string can save settings.
    - Added regression tests in `aicoOrgReadiness.test.ts`, `aicoUsageLedger.test.ts`, and `reporting.test.ts`.
  - Verified locally: `schemaDrift.ts` (`35 Aico migrations compared`, 0 drift), `migrationLayout`/`migrationLedger`/`imageLayout` (`3 files · 23/23 passed`), `aicoOrgReadiness` + `aicoUsageLedger` (`2 files · 26/26 passed`), `reporting.test.ts` (`21/21 passed`), `organization.ledger.test.ts` (`24/24 passed`), `bun run check` (`12 files · lint clean · tests 50 passed`), and `bun run check --type` (`types clean`).
- **Gotchas / Traps:** Keep `direction: ltr; text-align: right;` on `&:dir(rtl) input::placeholder` for LTR-formatted placeholders. Production `panachat-green` currently runs with `AICO_BILLING_LEDGER_MODE=shadow`, so after fixing `ORG_ZONE_REQUIRED` reports load cleanly without errors, while billed chart totals stay `0` until the separate Red-Zone ledger cutover to `enforce` is performed.
- **Exact Next Step:** Verify the preview for this branch at /org/org\_preview\_demo/overview as the seeded owner. Check tabs, hover, the narrow drawer and the token icon.

## ادامهٔ کار — 2026-12-22

- **پانایار و آنبوردینگ** — تصمیم [D-008](decisions.md#d-008--راهنمایی-کاربر-تا-اولین-خروجی-با-پانایار) ثبت شد. PANACHAT-304 و PANACHAT-307 در جریان‌اند و PANACHAT-311 در Testing است. در بازبینی بعدی، اتصال به آخرین مرحلهٔ آنبوردینگ و رسیدن کاربر آزمایشی به اولین خروجی با پرامپت قابل کپی را طبق PANACHAT-310 بررسی کنید.
- **دانش سازمانی** — [PANACHAT-240](https://plane.panafor.com/panaforai/browse/PANACHAT-240) در Backlog است. دامنه و دسترسی‌ها در ادامهٔ بازطراحی سازمان مشخص می‌شود.
- **وردپرس** — [PANACHAT-320](https://plane.panafor.com/panaforai/browse/PANACHAT-320) در Product Discovery است. کاربرد تولید و ویرایش محتوا را با مسیر کدنویسی صفحات در [CODE-34](https://plane.panafor.com/panaforai/browse/CODE-34) مقایسه کنید.
- **شواهد** — توضیحات تسک‌ها و داک به‌روز شدند. آزمون اجرایی در این نوبت انجام نشد.

## تحویل قبلی — 2026-12-20

D-006 moves the organization panel and reports to urgent priority now. PANACHAT-295 is in progress. PANACHAT-258, PANACHAT-183 and PANACHAT-282 through PANACHAT-286 are urgent Todo. Coordinate design and reporting scope with Mahdiyar. Keep the D-005 privacy boundary.

D-007 introduces the user-facing guide. Arash and Mahdiyar jointly own six urgent Todo items. Start with the two entry paths (PANACHAT-305) and verified product knowledge (PANACHAT-306). Cover discovery (PANACHAT-307), guided walkthroughs (PANACHAT-308), accessible model and tool recommendations (PANACHAT-309) and acceptance tests (PANACHAT-310). Documentation and planning only. No implementation or runtime tests.

## Previous handoff — 2026-12-17

Next major priority after upstream fixes (PANACHAT-262) — organization redesign and reports. Arash and Mahdiyar jointly own all seven Todo items. No implementation or runtime tests in this checkpoint.

- PANACHAT-258 and PANACHAT-183 — redesign and define the reporting experience. At canary fceda07701, OrgAdminMembers uses range filters for charts, while the dashboard member ranking has no range input.
- PANACHAT-282 and PANACHAT-283 — validate work categories on synthetic examples, define periods and denominators, and scope costs to the correct team at the time of usage.
- PANACHAT-284 and PANACHAT-285 — assigned assistants and the management reporting assistant.
- PANACHAT-286 — validate role boundaries, conversation privacy and cost reconciliation across both assistant surfaces. See D-004 and D-005.

### Manual top-ups

D-003 approved. PANACHAT-122 covers the payment screen and receipt submission. PANACHAT-280 covers verified wallet credit. PANACHAT-281 covers joint acceptance with KEN-11 through KEN-14. All are Todo. Agree on order identity, amount units and review status before implementation. Check both wallet types with both methods, duplicate delivery, authorization and interrupted settlement. Documentation only. No runtime tests.

## Active Handoff — 2026-12-12

بازسازی اولیهٔ مستندات مربوط به جلسهٔ PANA-8 در شاخهٔ canary، نسخهٔ محلی 223948b58e. هنگام بررسی، origin/canary در 94f38a61f2 بود. فایل‌های جدید در panachat-docs شامل PRD، تصمیم‌ها، وضعیت و راهنمای نگهداری هستند. پیش از تغییر کد، وضعیت شاخه را به‌روز بررسی کنید.

| شناسهٔ محلی | مرجع پلین    | وضعیت و شرط پایان                                             |
| ---------- | ------------ | ------------------------------------------------------------- |
| T-001      | PANACHAT-265 | در صف؛ تطبیق مصرف و جلوگیری از کسر تکراری همراه KEN-3         |
| T-002      | PANACHAT-264 | در صف؛ مقایسهٔ هزینه و انتخاب روش تأمین برای هر سرویس          |
| T-003      | PANACHAT-266 | بررسی محصول؛ فقط ارزیابی با دادهٔ ساختگی، بدون خواندن چت واقعی |

گام بعدی برای T-001 تعیین مسئول اجرای سقف‌های سازمانی است. مستندات قبلی، از جمله docs/aico/SHARED\_KEY\_LEDGER\_RUNBOOK.md، مدل محلی را شرح می‌دهند. آن‌ها را مدرک تکمیل مهاجرت تلقی نکنید.

## تاریخچه

### 2026-12-12 — PANA-8

- ثبت تصمیم‌های D-001 و D-002 و تهیهٔ پیش‌نویس محدود به جلسه.
- بررسی اسناد بودجه، مسیر ledger و تسک‌های پلین. کد محصول تغییر نکرد و تست اجرایی انجام نشد.
- تأیید پیش‌نویس و تطبیق با مستندات سایر اعضا باقی است.
