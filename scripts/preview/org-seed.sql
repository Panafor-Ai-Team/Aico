-- Throwaway Organization Workspace seed for ephemeral PR Previews only.
-- Invoked by .github/workflows/preview.yml with:
--   psql ... -v ON_ERROR_STOP=1 -v preview_email="$PREVIEW_EMAIL" < scripts/preview/org-seed.sql
--
-- Idempotent across re-runs; creates a realistic preview organization owned by
-- the preview account (with teams, members, budgets, a pending quota request,
-- and audit entries) so reviewers can inspect /org immediately in Preview.

BEGIN;

UPDATE users
SET phone_number_verified = true
WHERE email = :'preview_email';

INSERT INTO users (id, email, normalized_email, full_name, username, email_verified, phone_number_verified)
VALUES
  ('usr_prev_admin', 'leila.preview@preview.invalid', 'leila.preview@preview.invalid', 'لیلا صادقی', 'l.sadeghi', true, true),
  ('usr_prev_lead', 'reza.preview@preview.invalid', 'reza.preview@preview.invalid', 'رضا کریمی', 'r.karimi', true, true),
  ('usr_prev_member', 'sara.preview@preview.invalid', 'sara.preview@preview.invalid', 'سارا محمدی', 's.mohammadi', true, true)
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
  ('mem_prev_lead', 'org_preview_demo', 'usr_prev_lead', 'member', 'active', 1, now() - interval '25 days'),
  ('mem_prev_member', 'org_preview_demo', 'usr_prev_member', 'member', 'active', 1, now() - interval '20 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO organization_team_members (id, team_id, org_member_id)
VALUES
  ('tm_prev_owner', 'team_prev_general', 'mem_prev_owner'),
  ('tm_prev_admin', 'team_prev_general', 'mem_prev_admin'),
  ('tm_prev_lead', 'team_prev_sales', 'mem_prev_lead'),
  ('tm_prev_member', 'team_prev_sales', 'mem_prev_member')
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
  )
ON CONFLICT (id) DO NOTHING;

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
