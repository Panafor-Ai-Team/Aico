# وضعیت پاناچت

## Active Handoff — 2026-12-26 (`PANACHAT-310` · Panayar Onboarding + Hidden 3rd Panayar Wallet)

- **Active Task & Sub-step:** `PANACHAT-310` / `D-008` — Two-PR delivery:
  - **PR #1030** (`feat/panayar-onboarding-step`, `ee7c5496bd`, `Fixes #1029`): RTL inputs, Step 2 Program UI Language, real Panayar Inbox conversation persistence, right-sidebar RTL coachmark & arrow placement, and real Marketplace/Skills/Composio recommendations — **CI GREEN** (`Type Check` passed 1m58s, `Aico billing, migration and security suites` passed 5m4s).
  - **PR #2** (`feat/panayar-hidden-wallet`, stacked on `ee7c5496bd`, Red Zone — Billing/Ledger/Migration): hidden, capped 3rd Panayar-only fallback wallet (`panayar_wallets`) + server-verified authorization + invisible client composer gate — `در حال انجام` (opening PR for full CI + ParadeDB migration/schemaDrift verification).
- **Done vs. Verified (PR #2 — Hidden 3rd Panayar Wallet):**
  - Added `panayar_wallets` table (`packages/database/src/schemas/aico/wallets.ts`, `idGenerator.ts`), idempotent Aico migration (`packages/database/migrations-aico/20261226150000_add_panayar_wallets.sql`), journal entry (`meta/_journal.json`), and Drizzle v7 baseline snapshot (`meta/20261226150000_snapshot.json`).
  - Added server-only env controls (`packages/env/src/aico.ts`): `AICO_PANAYAR_WALLET_MODE` (`off | fallback | always`, default `fallback`), `AICO_PANAYAR_WALLET_LIMIT_MICRO_USD` (default `100_000`), `AICO_PANAYAR_WALLET_MAX_REQUESTS` (default `20`), `AICO_PANAYAR_WALLET_MAX_OUTPUT_TOKENS` (default `2048`), `AICO_PANAYAR_WALLET_ALLOWED_MODELS`, and `AICO_PANAYAR_INFERENCE_API_KEY`.
  - Extended `AicoUsageLedgerModel` (`packages/database/src/models/aicoUsageLedger.ts`), `attribution.ts`, and `createManagedBillingHooks` (`managedBillingHooks.ts`) with atomic hold-and-settle for `subject.type = 'panayar'` (always enforced even when global ledger mode is `off`/`shadow`, concurrency=1, request cap with refund on `released_rejected`, chat-only, completely isolated from `user_wallets`, `wallet_transactions`, `org_usage_events`, and excluded from `/wallet` `listUserUsage`).
  - Added unforgeable server-side Panayar eligibility (`apps/server/src/services/aico/panayarWallet.ts`, `managedPolicy.ts`, `ModelRuntime/index.ts`, `oneShot.ts`, `ServerLLMTransport.ts`, `/webapi/chat/[provider]/route.ts`, and dedicated `panayarOnboarding.generatePrompt` tRPC router) — `parseAicoBillingContext` strictly rejects client-sent `'panayar'`; eligibility is verified strictly in PostgreSQL (`agents.slug = 'inbox'` owned by `userId`).
  - Wired 100% invisible client gate (`aicoBilling.getMyBillingSources` returns only opaque boolean `panayarSubsidyAvailable`, never exposes `panayar` in `sources[]` or any balance; `useAicoBillingChatGate`, `useBusinessChatInputSendAreaPrefix`, `EditorInput`, `ChatInput`, `resolveBillingForRequest`, and `chatService` unblock Send solely on Panayar when subsidy is available).
  - Added Red-Zone tests (`aicoUsageLedger.panayar.test.ts`, `managedPolicy.panayar.test.ts`, `useAicoBillingChatGate.test.ts`, `resolveBillingForRequest.test.ts`, `panayarGuide.test.ts`).
  - **Not run locally:** `vitest`, `tsrs`, and `schemaDrift.ts` were not run locally (no `node_modules`/`bun` on this Windows host); verifying via GitHub Actions CI (`Type Check`, `Aico Tests`, `Migration Ledger / ParadeDB`).
- **Exact Next Step:** Push `feat/panayar-hidden-wallet`, open PR #2, verify all CI checks pass, and share live preview + visibility follow-up with the owner.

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
