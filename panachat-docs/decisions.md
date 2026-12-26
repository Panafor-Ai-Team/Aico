# تصمیم‌های پاناچت

## فهرست تصمیم‌های جاری

| شناسه | موضوع                                                             |
| ----- | ----------------------------------------------------------------- |
| D-012 | AI Manager chat defaults on with preset-only access when disabled |
| D-011 | AI Manager primary and fallback models                            |
| D-009 | Wallet-backed AI Manager with delegated workspace permissions     |
| D-008 | پانایار در آنبوردینگ و اولین خروجی                                |
| D-007 | PanaChat product guide                                            |
| D-006 | Urgent organization redesign and reporting                        |
| D-005 | Reporting scope and conversation privacy                          |
| D-004 | Organization redesign and two assistant roles                     |
| D-003 | Personal and organization top-ups                                 |
| D-002 | ارزیابی جداگانهٔ سرویس‌های خارجی                                   |
| D-001 | انتقال حسابداری مصرف به پاناکن                                    |

## D-012 — AI Manager chat defaults on with preset-only access when disabled

- **Date and status** — 2026-12-26 | Implemented locally, extends D-011
- **Decision** — Enable organization-funded chat by default wherever AI Manager and billing are available. Only explicit presets can run without managed chat in the workspace. Never substitute a preset for a failed model answer. Keep legacy reporting calls outside organization-funded chat.
- **Source** — Owner clarification after a valid date range produced an unsupported-question prompt.

## D-011 — AI Manager primary and fallback models

- **Date and status** — 2026-12-26 | Implemented locally, extends D-009
- **Decision** — Use managed DeepSeek V4.1 Flash first. Allow one MiniMax M3.1 Flash attempt for a transient provider failure or empty response. Recheck scope and model grants against the same organization allocation. Never retry a denied action, failed settlement or lost access.
- **Source** — Owner request for PANACHAT-295.

## D-009 — Wallet-backed AI Manager with delegated workspace permissions

- **Date and status** — 2026-12-26 | Product direction, rollout pending
- **Decision** — Answer free-form questions with managed DeepSeek. Charge the authenticated user's organization allocation under existing team limits. Selecting a reporting team changes the data scope. It cannot redirect charges to a different payer.
- **Access** — AI Manager must operate within the current user's organization permissions. Keep D-005 privacy boundaries and enforce permissions on every read and confirmed change. The user reviews proposed changes before execution.
- **Source** — Owner request in the PANACHAT-295 follow-up.

## D-008 — راهنمایی کاربر تا اولین خروجی با پانایار

- **تاریخ و وضعیت** — 2026-12-22 | دامنهٔ تأییدشدهٔ آنبوردینگ
- **ورود** — پانایار در آخرین مرحلهٔ آنبوردینگ معرفی شود و چند پیشنهاد آماده برای شروع ارائه کند. دکمهٔ «رد کردن» از ابتدا دیده شود و بعد از حدود پنج ثانیه در بازهٔ پیشنهادی سه تا پنج ثانیه فعال شود.
- **گفت‌وگو** — اگر کاربر هدف مشخصی ندارد، پانایار از شغل او بپرسد و طبق سقف پرسش‌های D-007 ادامه دهد. از پاسخ‌ها یک نمونهٔ مرتبط با کار کاربر و پرامپت شخصی در بلوکی با دکمهٔ واضح «کپی» بسازد.
- **نتیجه** — خط پایانی را برجسته کند و دقیق بگوید کاربر کدام بخش را باز کند و کدام مدل فعال و مجاز را برای گرفتن اولین خروجی انتخاب کند. اجرای پرامپت و بررسی نتیجه با کاربر است.
- **منابع** — [پیام آنبوردینگ در اسلک](https://panateamgroup.slack.com/archives/C0CUR2TPWKY/p1797954138245629)، [PANACHAT-304](https://plane.panafor.com/panaforai/browse/PANACHAT-304)، [PANACHAT-311](https://plane.panafor.com/panaforai/browse/PANACHAT-311) و [PANACHAT-310](https://plane.panafor.com/panaforai/browse/PANACHAT-310).

## D-007 — Teach users how to work with PanaChat

- **Date and status** — 2026-12-20 | Approved, urgent
- **Purpose** — Give users a product guide that knows the current PanaChat interface, available features, tools, skills and models. Keep this role separate from organization reporting and team assistants.
- **Known goal** — Go directly to the relevant feature. Explain where to click, how to prepare input, what to ask and how to check the result. Link to verified destinations when available. Recommend accessible models and tools with reasons, limitations and cost tradeoffs.
- **Discovery** — Ask about the user's work first. Ask at most four short follow-ups based on their answers, stopping sooner when possible. Suggest practical uses and a first step for each.
- **Boundaries** — Version one teaches users to do the work themselves. It does not execute tasks, change settings or act as a general chatbot. Keep instructions aligned with releases and verify availability in the user's current workspace. Acknowledge uncertainty when a path, price or permission cannot be verified.
- **Source** — Arash's confirmation. PANACHAT-305 through PANACHAT-310, jointly owned by Arash and Mahdiyar.

## D-006 — Expedite the organization workspace and reports

- **Date and status** — 2026-12-20 | Urgent delivery priority
- **Decision** — Start organization work now while upstream fixes conclude. Prioritize the panel redesign and management reports, including cost by activity, role boundaries and privacy checks. Preserve D-004 and D-005. The working session with Mahdiyar will cover delivery scope and sequencing.
- **Source** — Arash's direction. PANACHAT-258, PANACHAT-183, PANACHAT-282 through PANACHAT-286 and PANACHAT-295.

## D-005 — Show work categories without exposing conversations

- **Date and status** — 2026-12-17 | Approved scope
- **Context** — Team leads need to understand which activities consume their budget and assess whether that spend is useful.
- **Decision** — Report organization-funded cost, request count, model, activity topic and work category by period, member and authorized team. Neither managers nor their assistant may inspect conversations, titles, excerpts, summaries or attachments. Keep personal usage outside organization reporting.
- **Acceptance** — A lead can see that keyword clustering used 60% of a member's weekly budget. Distinguish that denominator from total spend. Show unknown categories and avoid treating spending as proof of productivity.
- **Open design** — Evaluate a controlled taxonomy on synthetic data. This decision authorizes no new processing of real chats for classification. Enforce scope server-side and test team changes and cross-organization isolation.
- **Source** — Arash's product direction, PANACHAT-183, PANACHAT-282, PANACHAT-283 and PANACHAT-286.

## D-004 — Prioritize the organization workspace after upstream stabilization

- **Date and status** — 2026-12-17 | Approved roadmap priority
- **Context** — Extend existing member, team, budget and wallet management in dedicated PanaChat components.
- **Decision** — The next major PanaChat priority is the organization redesign, including management reports, custom assistants that managers assign to members or teams, and a management assistant that answers questions from authorized reports under D-005.
- **Scope** — Start the management assistant with report queries. Financial actions and unrestricted data access are outside this scope.
- **Source** — Arash's product direction, PANACHAT-258, PANACHAT-284 and PANACHAT-285.

## D-003 — Manual top-ups inside PanaChat

- **Date and status** — 2026-12-17 | Approved for implementation
- **Context** — The managed provider change preserves PanaChat's existing personal and organization wallets.
- **Decision** — An authorized user selects a wallet and amount, copies the common card or Iranian IBAN (Sheba) details, submits proof and tracks review inside PanaChat. Show only enabled methods. Prefer reading the destination and switches from PanaKen when simple. Otherwise use matching configuration. Keep both switches after online payments launch.
- **Settlement** — Bind the original wallet, amount and unit to a unique order on the server. Only PanaKen administrators review receipts. Show requests for more evidence and rejection reasons. On verified approval, use the current PanaChat conversion and wallet transaction rules once. Reconcile interrupted delivery before showing a completed credit. No shared balance or second grant in PanaKen.
- **Source** — Company D-013, PANACHAT-122, PANACHAT-280, PANACHAT-281 and KEN-11 through KEN-14.

## D-002 — ارزیابی سرویس‌ها پیش از میزبانی داخلی

- تاریخ و وضعیت: 2026-12-12، معتبر
- زمینه و دلیل: هزینهٔ نگهداری و تقاضای واقعی برای هر سرویس متفاوت است.
- تصمیم: برای جست‌وجو، Composio و دیگر اتصال‌دهنده‌های LobeHub، گزینه‌های میزبانی داخلی، طرح رایگان و خرید سرویس جداگانه مقایسه شوند.
- مبنا: جلسهٔ PANA-8 و PANACHAT-264. با تغییر هزینه یا میزان استفاده بازبینی شود.

## D-001 — انتقال حسابداری مصرف به پاناکن

- تاریخ و وضعیت: 2026-12-12، معماری هدف تأیید شده و مهاجرت انجام نشده است.
- زمینه و دلیل: ثبت هزینه در دو محصول می‌تواند باعث اختلاف حساب یا کسر تکراری شود.
- تصمیم: پاناچت به‌عنوان مشتری به پاناکن وصل شود. شمارش توکن، حسابداری مصرف و اجرای قواعد صورتحساب بر عهدهٔ پاناکن باشد. پیش از حذف منطق محلی، تطبیق مالی و مسیر بازگشت بررسی شود.
- مبنا: جلسهٔ PANA-8، تصمیم شرکتی D-009، تسک‌های PANACHAT-265 و KEN-3.
- بازنگری: مسئول اجرای سقف بودجهٔ تیم‌های سازمانی باید پیش از مهاجرت روشن شود.
