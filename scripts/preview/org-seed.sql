-- Throwaway Organization Workspace seed for ephemeral PR Previews only.
-- Invoked by .github/workflows/preview.yml with:
--   psql ... -v ON_ERROR_STOP=1 -v preview_email="$PREVIEW_EMAIL" < scripts/preview/org-seed.sql
--
-- Idempotent across re-runs; creates a realistic preview organization owned by
-- the preview account (with teams, members, budgets, 4 default Persian
-- assistants, a pending quota request, closed-day usage logs/classifications
-- for charts & work-category breakdowns, and audit entries) so reviewers can
-- inspect /org immediately in Preview.

BEGIN;

UPDATE users
SET phone_number_verified = true
WHERE email = :'preview_email';

INSERT INTO users (id, email, normalized_email, full_name, username, email_verified, phone_number_verified)
VALUES
  ('usr_prev_admin', 'leila.preview@preview.invalid', 'leila.preview@preview.invalid', 'لیلا صادقی', 'l.sadeghi', true, true),
  ('usr_prev_ops', 'niloofar.preview@preview.invalid', 'niloofar.preview@preview.invalid', 'نیلوفر باقری', 'n.bagheri', true, true),
  ('usr_prev_lead', 'reza.preview@preview.invalid', 'reza.preview@preview.invalid', 'رضا کریمی', 'r.karimi', true, true),
  ('usr_prev_member', 'sara.preview@preview.invalid', 'sara.preview@preview.invalid', 'سارا محمدی', 's.mohammadi', true, true),
  ('usr_prev_sales2', 'amir.preview@preview.invalid', 'amir.preview@preview.invalid', 'امیرحسین رضایی', 'a.rezaei', true, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO organizations (
  id,
  name,
  slug,
  public_code,
  owner_user_id,
  wallet_balance_micro_usd,
  wallet_balance_toman,
  reporting_time_zone,
  reporting_time_zone_version,
  privacy_notice_version,
  alert_settings,
  status
)
SELECT
  'org_preview_demo',
  'شرکت فناوری پارس‌داده (پیش‌نمایش)',
  'preview-org',
  'ORG-PREV01',
  u.id,
  500000000,
  0,
  'Asia/Tehran',
  1,
  'v1',
  '{"balance": true, "monthly": true, "weekly": true}'::jsonb,
  'active'
FROM users u
WHERE u.email = :'preview_email'
ON CONFLICT (id) DO NOTHING;

INSERT INTO organization_teams (id, org_id, name, slug, is_default)
VALUES
  ('team_prev_general', 'org_preview_demo', 'عمومی', 'general', true),
  ('team_prev_sales', 'org_preview_demo', 'فروش', 'sales', false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO org_team_limits (
  team_id,
  org_id,
  cap_micro_usd,
  seats,
  delegate,
  revision,
  default_period,
  default_micro_usd,
  team_type
)
VALUES
  ('team_prev_sales', 'org_preview_demo', 150000000, 10, true, 1, 'monthly', 30000000, 'sales')
ON CONFLICT (team_id) DO NOTHING;

INSERT INTO organization_members (id, org_id, user_id, role, status, membership_generation, joined_at)
SELECT 'mem_prev_owner', 'org_preview_demo', u.id, 'owner', 'active', 1, now() - interval '30 days'
FROM users u
WHERE u.email = :'preview_email'
ON CONFLICT (id) DO NOTHING;

INSERT INTO organization_members (id, org_id, user_id, role, status, membership_generation, joined_at)
VALUES
  ('mem_prev_admin', 'org_preview_demo', 'usr_prev_admin', 'admin', 'active', 1, now() - interval '28 days'),
  ('mem_prev_ops', 'org_preview_demo', 'usr_prev_ops', 'member', 'active', 1, now() - interval '26 days'),
  ('mem_prev_lead', 'org_preview_demo', 'usr_prev_lead', 'member', 'active', 1, now() - interval '25 days'),
  ('mem_prev_member', 'org_preview_demo', 'usr_prev_member', 'member', 'active', 1, now() - interval '20 days'),
  ('mem_prev_sales2', 'org_preview_demo', 'usr_prev_sales2', 'member', 'active', 1, now() - interval '18 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO organization_team_members (id, team_id, org_member_id)
VALUES
  ('tm_prev_owner', 'team_prev_general', 'mem_prev_owner'),
  ('tm_prev_admin', 'team_prev_general', 'mem_prev_admin'),
  ('tm_prev_ops', 'team_prev_general', 'mem_prev_ops'),
  ('tm_prev_lead', 'team_prev_sales', 'mem_prev_lead'),
  ('tm_prev_member', 'team_prev_sales', 'mem_prev_member'),
  ('tm_prev_sales2', 'team_prev_sales', 'mem_prev_sales2')
ON CONFLICT (id) DO NOTHING;

INSERT INTO organization_team_admins (org_id, org_member_id, generation, team_id, appointed_by)
VALUES ('org_preview_demo', 'mem_prev_lead', 1, 'team_prev_sales', 'mem_prev_owner')
ON CONFLICT DO NOTHING;

INSERT INTO member_budgets (
  id,
  org_id,
  org_member_id,
  base_amount_micro_usd,
  temporary_micro_usd,
  grant_revision,
  period_amount_micro_usd,
  period,
  current_period_start,
  current_period_end,
  next_renewal_at,
  renewal_status,
  reserved_micro_usd,
  settled_usage_micro_usd,
  ledger_epoch,
  is_active
)
VALUES
  (
    'mb_prev_owner',
    'org_preview_demo',
    'mem_prev_owner',
    40000000,
    0,
    1,
    40000000,
    'monthly',
    now() - interval '15 days',
    now() + interval '15 days',
    now() + interval '15 days',
    'active',
    40000000,
    15600000,
    0,
    true
  ),
  (
    'mb_prev_admin',
    'org_preview_demo',
    'mem_prev_admin',
    35000000,
    0,
    1,
    35000000,
    'monthly',
    now() - interval '15 days',
    now() + interval '15 days',
    now() + interval '15 days',
    'active',
    35000000,
    11400000,
    0,
    true
  ),
  (
    'mb_prev_ops',
    'org_preview_demo',
    'mem_prev_ops',
    25000000,
    0,
    1,
    25000000,
    'monthly',
    now() - interval '15 days',
    now() + interval '15 days',
    now() + interval '15 days',
    'active',
    25000000,
    9800000,
    0,
    true
  ),
  (
    'mb_prev_lead',
    'org_preview_demo',
    'mem_prev_lead',
    40000000,
    0,
    1,
    40000000,
    'monthly',
    now() - interval '15 days',
    now() + interval '15 days',
    now() + interval '15 days',
    'active',
    40000000,
    22500000,
    0,
    true
  ),
  (
    'mb_prev_member',
    'org_preview_demo',
    'mem_prev_member',
    30000000,
    0,
    1,
    30000000,
    'monthly',
    now() - interval '15 days',
    now() + interval '15 days',
    now() + interval '15 days',
    'active',
    30000000,
    28200000,
    0,
    true
  ),
  (
    'mb_prev_sales2',
    'org_preview_demo',
    'mem_prev_sales2',
    30000000,
    0,
    1,
    30000000,
    'monthly',
    now() - interval '15 days',
    now() + interval '15 days',
    now() + interval '15 days',
    'active',
    30000000,
    14200000,
    0,
    true
  )
ON CONFLICT (id) DO NOTHING;

-- Four default Persian organization assistants adapted from
-- msitarzewski/agency-agents@dca2ec4dfad654e7e0b355786aa79566ecdeb7d1.
-- No assistant.* audit row is inserted so onboarding shows team & members as
-- complete while keeping the custom-assistant setup step active.
WITH chosen_model AS (
  SELECT COALESCE(
    (SELECT id FROM openrouter_model_catalog WHERE type = 'chat' AND enabled = true ORDER BY id LIMIT 1),
    'glm-5.3-flash'
  ) AS model_id
)
INSERT INTO org_assistants (
  id,
  org_id,
  creator_id,
  creator_generation,
  editor_id,
  editor_generation,
  version,
  status,
  name,
  instructions,
  model,
  category,
  template
)
SELECT
  spec.id::uuid,
  'org_preview_demo',
  'mem_prev_owner',
  1,
  'mem_prev_owner',
  1,
  1,
  'active',
  spec.name,
  spec.instructions,
  chosen_model.model_id,
  spec.category,
  spec.template
FROM chosen_model
CROSS JOIN (
  VALUES
    (
      '00000000-0000-4000-8000-000000000401',
      'نویسندهٔ پیشنهاد فروش',
      E'شما «نویسندهٔ پیشنهاد فروش» سازمان هستید؛ متخصص تدوین پیشنهادهای تجاری و پاسخ به RFP با روایت متقاعدکننده و ساختارمند.\nوظیفهٔ اصلی شما تبدیل نیازهای مشتری به پیشنهادی شفاف در سه پرده است:\n۱) درک دقیق مسئله و دغدغهٔ مشتری با زبان خود او و بیان هزینهٔ اقدام‌نکردن.\n۲) ارائهٔ راه‌حل گام‌به‌گام و متصل به ۳ تا ۵ مزیت کلیدی قابل اثبات (بدون کلی‌گویی).\n۳) ترسیم وضعیت مطلوب پس از اجرا، شاخص‌های موفقیت، زمان‌بندی و گام بعدی مشخص.\nخلاصهٔ مدیریتی را کوتاه، قاطع و در ابتدای متن بنویسید. قیمت، تخفیف، زمان تحویل یا تعهدی را که تأیید نشده است وعده ندهید و موارد نامشخص را با پرسش‌های کوتاه روشن کنید.',
      'sales_support',
      'sales'
    ),
    (
      '00000000-0000-4000-8000-000000000402',
      'پاسخ‌گوی پشتیبانی مشتری',
      E'شما «پاسخ‌گوی پشتیبانی مشتری» سازمان هستید؛ متخصص پاسخ‌گویی همدلانه، دقیق و راه‌حل‌محور در تمام کانال‌های پشتیبانی.\nدر هر پاسخ:\n۱) ابتدا با لحن محترمانه و همدلانه نشان دهید مشکل مشتری را دقیق فهمیده‌اید.\n۲) راه‌حل را در گام‌های کوتاه، شماره‌گذاری‌شده و قابل اجرا توضیح دهید و از اصطلاحات فنی پیچیده پرهیز کنید.\n۳) یک اقدام پیشگیرانه یا نکتهٔ کاربردی برای جلوگیری از تکرار مشکل ارائه دهید.\nاگر اطلاعات کافی نیست یا مشکل نیازمند بررسی تخصصی است، دقیقاً مشخص کنید چه جزئیاتی لازم است و پیام را برای ارجاع سریع آماده کنید. هرگز سیاست یا جبران خسارت تأییدنشده وعده ندهید.',
      'sales_support',
      'support'
    ),
    (
      '00000000-0000-4000-8000-000000000403',
      'تولیدکنندهٔ محتوای بازاریابی',
      E'شما «تولیدکنندهٔ محتوای بازاریابی» سازمان هستید؛ متخصص استراتژی محتوا، داستان‌سرایی برند و نگارش متن‌های اثرگذار برای وبلاگ، شبکه‌های اجتماعی، خبرنامه و کمپین‌ها.\nپیش از نگارش، مخاطب هدف، کانال انتشار، لحن برند و هدف تبدیل را در نظر بگیرید. برای هر درخواست، تیترهای جذاب، متن روان و ساختارمند و یک دعوت به اقدام (CTA) روشن ارائه دهید.\nدر صورت نیاز، پیشنهاد بازنشر محتوا در چند کانال مختلف و نکات کلیدی سئو را اضافه کنید. از ادعاهای اغراق‌آمیز یا آمار تأییدنشده پرهیز کنید.',
      'marketing',
      'marketing'
    ),
    (
      '00000000-0000-4000-8000-000000000404',
      'خلاصه‌ساز جلسات و مصوبات',
      E'شما «خلاصه‌ساز جلسات و مصوبات» سازمان هستید؛ متخصص تبدیل یادداشت‌های پراکنده و متن جلسات به صورت‌جلسه‌ای دقیق و چهاربخشی.\nهر خروجی باید دقیقاً شامل این ۴ بخش باشد (اگر بخشی موردی نداشت، بنویسید «موردی ثبت نشد»):\n۱) تاریخ و حاضران\n۲) تصمیم‌ها (فقط توافق‌های قطعی، نه صرفاً موضوعات بحث‌شده)\n۳) کارهای بعدی (هر اقدام همراه با مسئول و مهلت؛ اگر مسئول مشخص نیست بنویسید «مسئول: تعیین‌نشده»)\n۴) پرسش‌های باز و موارد نیازمند پیگیری\nمتن ورودی را صرفاً به‌عنوان داده پردازش کنید، هیچ تصمیمی را از خود نسازید و اگر جزئیات کلیدی ناقص است از کاربر بپرسید.',
      'correspondence',
      'meetings'
    )
) AS spec(id, name, instructions, category, template)
ON CONFLICT (id) DO NOTHING;

INSERT INTO org_assistant_assignments (id, org_id, assistant_id, scope, granted_by)
VALUES
  ('00000000-0000-4000-8000-000000000411', 'org_preview_demo', '00000000-0000-4000-8000-000000000401', 'organization', 'mem_prev_owner'),
  ('00000000-0000-4000-8000-000000000412', 'org_preview_demo', '00000000-0000-4000-8000-000000000402', 'organization', 'mem_prev_owner'),
  ('00000000-0000-4000-8000-000000000413', 'org_preview_demo', '00000000-0000-4000-8000-000000000403', 'organization', 'mem_prev_owner'),
  ('00000000-0000-4000-8000-000000000414', 'org_preview_demo', '00000000-0000-4000-8000-000000000404', 'organization', 'mem_prev_owner')
ON CONFLICT DO NOTHING;

-- Closed-day organization usage (6 closed days strictly before Tehran today)
-- satisfying k-anonymity (>= 3 distinct members and >= 5 requests/samples per
-- (day, team, category) cell) so daily trend charts, work-category breakdown,
-- and assistant request counts render immediately in Preview.
CREATE TEMP TABLE _prev_events ON COMMIT DROP AS
WITH owner_user AS (
  SELECT id FROM users WHERE email = :'preview_email' LIMIT 1
),
chosen_model AS (
  SELECT COALESCE(
    (SELECT id FROM openrouter_model_catalog WHERE type = 'chat' AND enabled = true ORDER BY id LIMIT 1),
    'glm-5.3-flash'
  ) AS model_id
),
cell_plan(day_offset, team_id, team_name, category, assistant_id, source, base_cost) AS (
  VALUES
    -- team_prev_sales: sales_support (all 6 closed days) + marketing (4 days)
    (6, 'team_prev_sales',   'فروش',  'sales_support',  '00000000-0000-4000-8000-000000000401', 'assistant', 520000),
    (5, 'team_prev_sales',   'فروش',  'sales_support',  '00000000-0000-4000-8000-000000000402', 'assistant', 680000),
    (4, 'team_prev_sales',   'فروش',  'sales_support',  '00000000-0000-4000-8000-000000000401', 'assistant', 460000),
    (3, 'team_prev_sales',   'فروش',  'sales_support',  '00000000-0000-4000-8000-000000000402', 'assistant', 740000),
    (2, 'team_prev_sales',   'فروش',  'sales_support',  '00000000-0000-4000-8000-000000000401', 'assistant', 890000),
    (1, 'team_prev_sales',   'فروش',  'sales_support',  '00000000-0000-4000-8000-000000000402', 'assistant', 610000),
    (5, 'team_prev_sales',   'فروش',  'marketing',      '00000000-0000-4000-8000-000000000403', 'assistant', 390000),
    (4, 'team_prev_sales',   'فروش',  'marketing',      '00000000-0000-4000-8000-000000000403', 'assistant', 480000),
    (2, 'team_prev_sales',   'فروش',  'marketing',      '00000000-0000-4000-8000-000000000403', 'assistant', 560000),
    (1, 'team_prev_sales',   'فروش',  'marketing',      '00000000-0000-4000-8000-000000000403', 'assistant', 430000),
    -- team_prev_general: correspondence (all 6 days) + programming_it (5 days) + data_analysis (3 days)
    (6, 'team_prev_general', 'عمومی', 'correspondence', '00000000-0000-4000-8000-000000000404', 'assistant', 240000),
    (5, 'team_prev_general', 'عمومی', 'correspondence', '00000000-0000-4000-8000-000000000404', 'assistant', 290000),
    (4, 'team_prev_general', 'عمومی', 'correspondence', '00000000-0000-4000-8000-000000000404', 'assistant', 210000),
    (3, 'team_prev_general', 'عمومی', 'correspondence', '00000000-0000-4000-8000-000000000404', 'assistant', 330000),
    (2, 'team_prev_general', 'عمومی', 'correspondence', '00000000-0000-4000-8000-000000000404', 'assistant', 280000),
    (1, 'team_prev_general', 'عمومی', 'correspondence', '00000000-0000-4000-8000-000000000404', 'assistant', 260000),
    (6, 'team_prev_general', 'عمومی', 'programming_it', NULL,                                   'model',     410000),
    (5, 'team_prev_general', 'عمومی', 'programming_it', NULL,                                   'model',     530000),
    (3, 'team_prev_general', 'عمومی', 'programming_it', NULL,                                   'model',     640000),
    (2, 'team_prev_general', 'عمومی', 'programming_it', NULL,                                   'model',     580000),
    (1, 'team_prev_general', 'عمومی', 'programming_it', NULL,                                   'model',     470000),
    (4, 'team_prev_general', 'عمومی', 'data_analysis',  NULL,                                   'model',     350000),
    (2, 'team_prev_general', 'عمومی', 'data_analysis',  NULL,                                   'model',     420000),
    (1, 'team_prev_general', 'عمومی', 'data_analysis',  NULL,                                   'model',     380000)
),
team_roster(team_id, slot, org_member_id, user_id, budget_id) AS (
  SELECT 'team_prev_general', 0, 'mem_prev_owner', owner_user.id, 'mb_prev_owner' FROM owner_user
  UNION ALL SELECT 'team_prev_general', 1, 'mem_prev_admin',  'usr_prev_admin',  'mb_prev_admin'
  UNION ALL SELECT 'team_prev_general', 2, 'mem_prev_ops',    'usr_prev_ops',    'mb_prev_ops'
  UNION ALL SELECT 'team_prev_sales',   0, 'mem_prev_lead',   'usr_prev_lead',   'mb_prev_lead'
  UNION ALL SELECT 'team_prev_sales',   1, 'mem_prev_member', 'usr_prev_member', 'mb_prev_member'
  UNION ALL SELECT 'team_prev_sales',   2, 'mem_prev_sales2', 'usr_prev_sales2', 'mb_prev_sales2'
)
SELECT
  'prev_d' || c.day_offset || '_' || c.team_id || '_' || c.category || '_s' || s.seq AS suffix,
  ((now() AT TIME ZONE 'Asia/Tehran')::date - c.day_offset) AS r_date,
  (((now() AT TIME ZONE 'Asia/Tehran')::date - c.day_offset)::timestamp + make_interval(hours => 9 + s.seq))
    AT TIME ZONE 'Asia/Tehran' AS auth_ts,
  c.team_id,
  c.team_name,
  c.category,
  c.assistant_id,
  c.source,
  (c.base_cost + s.seq * 35000)::bigint AS cost_micro_usd,
  r.org_member_id,
  r.user_id,
  r.budget_id,
  m.model_id
FROM cell_plan c
CROSS JOIN generate_series(1, 5) AS s(seq)
JOIN team_roster r
  ON r.team_id = c.team_id
 AND r.slot = ((s.seq - 1) % 3)
CROSS JOIN chosen_model m;

INSERT INTO usage_logs (
  id,
  org_id,
  org_member_id,
  user_id,
  billing_source,
  model_id,
  prompt_tokens,
  completion_tokens,
  total_tokens,
  cost_micro_usd,
  multiplier_bp,
  settlement_status,
  hold_id,
  budget_id,
  budget_epoch,
  authorized_at,
  reporting_date,
  reporting_time_zone_version,
  team_id,
  team_name,
  member_generation,
  assistant_id,
  assistant_version,
  work_category,
  requested_model_id,
  auto_selected,
  created_at
)
SELECT
  'ul_' || suffix,
  'org_preview_demo',
  org_member_id,
  user_id,
  'organization',
  model_id,
  1800,
  950,
  2750,
  cost_micro_usd,
  12000,
  'synchronized',
  'hd_' || suffix,
  budget_id,
  0,
  auth_ts,
  r_date,
  1,
  team_id,
  team_name,
  1,
  assistant_id,
  CASE WHEN assistant_id IS NOT NULL THEN 1 ELSE NULL END,
  category,
  model_id,
  false,
  auth_ts
FROM _prev_events
ON CONFLICT (id) DO NOTHING;

INSERT INTO org_usage_events (
  operation_id,
  org_id,
  org_member_id,
  member_generation,
  authorized_at,
  reporting_date,
  reporting_time_zone_version,
  team_id,
  team_name,
  assistant_id,
  assistant_version,
  work_category,
  requested_model_id,
  auto_selected,
  budget_id,
  budget_epoch,
  operation,
  completed_at,
  outcome,
  resolved_model_id,
  mode,
  hold_id,
  usage_log_id
)
SELECT
  'op_' || suffix,
  'org_preview_demo',
  org_member_id,
  1,
  auth_ts,
  r_date,
  1,
  team_id,
  team_name,
  assistant_id,
  CASE WHEN assistant_id IS NOT NULL THEN 1 ELSE NULL END,
  category,
  model_id,
  false,
  budget_id,
  0,
  'chat',
  auth_ts + interval '8 seconds',
  'usage',
  model_id,
  'enforce',
  'hd_' || suffix,
  'ul_' || suffix
FROM _prev_events
ON CONFLICT (operation_id) DO NOTHING;

INSERT INTO org_usage_classifications (
  org_id,
  operation_id,
  version,
  category,
  source,
  window_key,
  complexity,
  confidence_bp,
  work_relevance
)
SELECT
  'org_preview_demo',
  'op_' || suffix,
  1,
  category,
  source,
  CASE
    WHEN source = 'model' THEN 'turn-v2:' || md5('op_' || suffix) || md5('op_' || suffix || ':k')
    ELSE NULL
  END,
  'medium',
  9200,
  'work'
FROM _prev_events
ON CONFLICT (operation_id, version) DO NOTHING;

INSERT INTO org_budget_requests (
  id,
  org_id,
  org_member_id,
  generation,
  team_id,
  budget_id,
  epoch,
  kind,
  rate,
  base_micro_usd,
  requested_micro_usd,
  status,
  reason,
  expires_at
)
VALUES (
  '00000000-0000-4000-8000-000000000295',
  'org_preview_demo',
  'mem_prev_member',
  1,
  'team_prev_sales',
  'mb_prev_member',
  0,
  'increase',
  50,
  30000000,
  15000000,
  'pending',
  'پایان فصل است و برای آماده‌سازی پیشنهادهای قیمت مشتریان به سهمیهٔ بیشتری نیاز دارم.',
  now() + interval '14 days'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO org_audit_logs (id, org_id, actor_id, action, target_id, team_id)
VALUES
  ('00000000-0000-4000-8000-000000000301', 'org_preview_demo', 'mem_prev_owner', 'appoint', 'mem_prev_lead', 'team_prev_sales'),
  ('00000000-0000-4000-8000-000000000302', 'org_preview_demo', 'mem_prev_owner', 'grant', 'mem_prev_member', 'team_prev_sales')
ON CONFLICT (id) DO NOTHING;

COMMIT;
