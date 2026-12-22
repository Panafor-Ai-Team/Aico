CREATE TABLE "org_assistant_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"team_id" text,
	"member_id" text,
	"generation" integer,
	"granted_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "org_assignment_target" CHECK ((
 ("org_assistant_assignments"."scope"='organization' AND "org_assistant_assignments"."team_id" IS NULL AND "org_assistant_assignments"."member_id" IS NULL AND "org_assistant_assignments"."generation" IS NULL)
 OR ("org_assistant_assignments"."scope"='team' AND "org_assistant_assignments"."team_id" IS NOT NULL AND "org_assistant_assignments"."member_id" IS NULL AND "org_assistant_assignments"."generation" IS NULL)
 OR ("org_assistant_assignments"."scope"='member' AND "org_assistant_assignments"."team_id" IS NULL AND "org_assistant_assignments"."member_id" IS NOT NULL AND "org_assistant_assignments"."generation" IS NOT NULL AND "org_assistant_assignments"."generation">0)
 ))
);
--> statement-breakpoint
CREATE TABLE "org_assistant_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"version" integer NOT NULL,
	"content" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "org_source_erasure" CHECK (("org_assistant_sources"."revoked_at" IS NULL)=("org_assistant_sources"."content" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "org_assistant_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"prompt" text NOT NULL,
	"reply" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_assistants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"creator_id" text NOT NULL,
	"creator_generation" integer NOT NULL,
	"editor_id" text NOT NULL,
	"editor_generation" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"model" text NOT NULL,
	"category" text NOT NULL,
	"template" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_assistant_scope" UNIQUE("org_id","id"),
	CONSTRAINT "org_assistant_status" CHECK ("org_assistants"."status" IN ('active','disabled') AND "org_assistants"."version">0)
);
--> statement-breakpoint
CREATE TABLE "member_budget_cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"budget_id" text NOT NULL,
	"epoch" integer NOT NULL,
	"period" text NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"base_micro_usd" bigint,
	"temporary_micro_usd" bigint,
	"funded_micro_usd" bigint NOT NULL,
	"spent_micro_usd" bigint NOT NULL,
	"held_micro_usd" bigint NOT NULL,
	"refund_micro_usd" bigint NOT NULL,
	"prepaid_micro_usd" bigint NOT NULL,
	"close_reason" text NOT NULL,
	"request_count" integer NOT NULL,
	"revision" integer NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_cycle_nonnegative" CHECK ("member_budget_cycles"."epoch">=0 AND "member_budget_cycles"."generation">0 AND "member_budget_cycles"."request_count">=0 AND "member_budget_cycles"."funded_micro_usd">=0 AND "member_budget_cycles"."spent_micro_usd">=0 AND "member_budget_cycles"."held_micro_usd">=0 AND "member_budget_cycles"."refund_micro_usd">=0 AND "member_budget_cycles"."prepaid_micro_usd">=0)
);
--> statement-breakpoint
CREATE TABLE "org_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"target_id" text NOT NULL,
	"team_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_budget_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"team_id" text NOT NULL,
	"budget_id" text,
	"epoch" integer,
	"kind" text NOT NULL,
	"rate" integer,
	"base_micro_usd" bigint,
	"requested_micro_usd" bigint,
	"approved_micro_usd" bigint,
	"parent_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"decision_reason" text,
	"decision_fingerprint" text,
	"reviewer_id" text,
	"reason" text,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_request_status" CHECK ("org_budget_requests"."status" IN ('pending','escalated','approved','expired','cancelled','rejected')),
	CONSTRAINT "org_request_scope" CHECK ("org_budget_requests"."generation">0 AND (("org_budget_requests"."kind"='initial' AND "org_budget_requests"."budget_id" IS NULL AND "org_budget_requests"."epoch" IS NULL AND "org_budget_requests"."rate" IS NULL)
     OR ("org_budget_requests"."kind"='increase' AND "org_budget_requests"."budget_id" IS NOT NULL AND "org_budget_requests"."epoch" IS NOT NULL AND "org_budget_requests"."rate" IS NOT NULL AND "org_budget_requests"."requested_micro_usd" IS NOT NULL))),
	CONSTRAINT "org_request_amounts" CHECK ("org_budget_requests"."requested_micro_usd">0 AND "org_budget_requests"."approved_micro_usd">0 AND "org_budget_requests"."base_micro_usd">=0 AND "org_budget_requests"."rate" IN (25,50,100))
);
--> statement-breakpoint
CREATE TABLE "org_edit_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"digest" text NOT NULL,
	"operation" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"applied_at" timestamp with time zone,
	"wallet_delta_micro_usd" bigint,
	"self_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_grant_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"team_id" text,
	"budget_id" text NOT NULL,
	"epoch" integer NOT NULL,
	"source_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_micro_usd" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"event_id" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "org_team_limits" (
	"team_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"cap_micro_usd" bigint,
	"seats" integer,
	"delegate" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"default_period" text,
	"default_micro_usd" bigint,
	"team_type" text,
	CONSTRAINT "org_team_positive_limits" CHECK ("org_team_limits"."cap_micro_usd">=0 AND "org_team_limits"."seats">0 AND "org_team_limits"."default_micro_usd">0 AND ("org_team_limits"."default_micro_usd" IS NULL)=("org_team_limits"."default_period" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "org_usage_turn_links" (
	"operation_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"topic_id" text NOT NULL,
	"turn_id" text NOT NULL,
	"message_id" text NOT NULL,
	"source_revision" timestamp with time zone NOT NULL,
	"segment_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_team_admins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"team_id" text NOT NULL,
	"appointed_by" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_manager_limits" (
	"org_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"minute" bigint NOT NULL,
	"calls" integer NOT NULL,
	"day" integer NOT NULL,
	"tokens" bigint NOT NULL,
	"cost_micro_usd" bigint NOT NULL,
	CONSTRAINT "org_manager_limits_org_id_actor_id_pk" PRIMARY KEY("org_id","actor_id"),
	CONSTRAINT "org_manager_limits_nonnegative" CHECK ("org_manager_limits"."calls" >= 0 AND "org_manager_limits"."tokens" >= 0 AND "org_manager_limits"."cost_micro_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "org_classifier_budget_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"reserved_micro_usd" bigint NOT NULL,
	CONSTRAINT "org_classifier_budget_positive" CHECK ("org_classifier_budget_days"."reserved_micro_usd">=0)
);
--> statement-breakpoint
CREATE TABLE "org_classifier_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operation_id" text NOT NULL,
	"version" integer NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_id" uuid,
	"failure" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_classifier_attempts" CHECK ("org_classifier_jobs"."attempts">=0),
	CONSTRAINT "org_classifier_lease" CHECK (("org_classifier_jobs"."state"='leased')=("org_classifier_jobs"."lease_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "org_manager_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"revision" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_manager_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"organization_wide" boolean NOT NULL,
	"team_ids" text[] NOT NULL,
	"member_id" text,
	"member_generation" integer,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "org_manager_dates" CHECK ("org_manager_threads"."from_day" <= "org_manager_threads"."to_day" AND ("org_manager_threads"."member_id" IS NULL) = ("org_manager_threads"."member_generation" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "org_report_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"cadence" text NOT NULL,
	"threshold_micro_usd" bigint,
	"below" boolean DEFAULT false NOT NULL,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_summary_day" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_report_threshold" CHECK ("org_report_schedules"."threshold_micro_usd" > 0)
);
--> statement-breakpoint
CREATE TABLE "org_usage_classifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"version" integer NOT NULL,
	"category" text NOT NULL,
	"source" text NOT NULL,
	"window_key" text,
	"complexity" text,
	"confidence_bp" integer,
	"work_relevance" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_usage_confidence" CHECK ("org_usage_classifications"."confidence_bp" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
ALTER TABLE "member_budgets" ADD COLUMN "base_amount_micro_usd" bigint;--> statement-breakpoint
ALTER TABLE "member_budgets" ADD COLUMN "temporary_micro_usd" bigint;--> statement-breakpoint
ALTER TABLE "member_budgets" ADD COLUMN "grant_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "assistant_ids" text[];--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "inviter_generation" integer;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "accepted_funding" text;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "accepted_membership_generation" integer;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "accepted_by_user_id" text;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "promised_amount_micro_usd" bigint;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "promised_period" text;--> statement-breakpoint
ALTER TABLE "org_assistant_assignments" ADD CONSTRAINT "org_assignment_assistant_fk" FOREIGN KEY ("org_id","assistant_id") REFERENCES "public"."org_assistants"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_assistant_sources" ADD CONSTRAINT "org_source_assistant_fk" FOREIGN KEY ("org_id","assistant_id") REFERENCES "public"."org_assistants"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_assistant_turns" ADD CONSTRAINT "org_assistant_turns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_assistant_turns" ADD CONSTRAINT "org_turn_assistant_fk" FOREIGN KEY ("org_id","assistant_id") REFERENCES "public"."org_assistants"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_assistants" ADD CONSTRAINT "org_assistants_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_manager_limits" ADD CONSTRAINT "org_manager_limits_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_classifier_jobs" ADD CONSTRAINT "org_classifier_jobs_operation_id_org_usage_events_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."org_usage_events"("operation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_manager_answers" ADD CONSTRAINT "org_manager_answers_thread_id_org_manager_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."org_manager_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_manager_threads" ADD CONSTRAINT "org_manager_threads_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_manager_threads" ADD CONSTRAINT "org_manager_threads_org_member_id_organization_members_id_fk" FOREIGN KEY ("org_member_id") REFERENCES "public"."organization_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_report_schedules" ADD CONSTRAINT "org_report_schedules_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_report_schedules" ADD CONSTRAINT "org_report_schedules_org_member_id_organization_members_id_fk" FOREIGN KEY ("org_member_id") REFERENCES "public"."organization_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_usage_classifications" ADD CONSTRAINT "org_usage_classifications_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_usage_classifications" ADD CONSTRAINT "org_usage_classifications_operation_id_org_usage_events_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."org_usage_events"("operation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "org_assignment_org_live" ON "org_assistant_assignments" USING btree ("org_id","assistant_id") WHERE "org_assistant_assignments"."scope"='organization' AND "org_assistant_assignments"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "org_assignment_team_live" ON "org_assistant_assignments" USING btree ("org_id","assistant_id","team_id") WHERE "org_assistant_assignments"."scope"='team' AND "org_assistant_assignments"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "org_assignment_member_live" ON "org_assistant_assignments" USING btree ("org_id","assistant_id","member_id","generation") WHERE "org_assistant_assignments"."scope"='member' AND "org_assistant_assignments"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "org_source_live" ON "org_assistant_sources" USING btree ("org_id","assistant_id") WHERE "org_assistant_sources"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "org_turn_request" ON "org_assistant_turns" USING btree ("user_id","request_id");--> statement-breakpoint
CREATE INDEX "org_turn_history" ON "org_assistant_turns" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "org_turn_context" ON "org_assistant_turns" USING btree ("org_id","assistant_id","member_id","generation","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "member_cycle_epoch" ON "member_budget_cycles" USING btree ("budget_id","epoch");--> statement-breakpoint
CREATE INDEX "member_cycle_history" ON "member_budget_cycles" USING btree ("org_id","org_member_id","generation","epoch");--> statement-breakpoint
CREATE INDEX "org_audit_history" ON "org_audit_logs" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "org_request_one_open" ON "org_budget_requests" USING btree ("org_id","org_member_id","generation") WHERE "org_budget_requests"."status" IN ('pending','escalated') AND "org_budget_requests"."parent_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "org_request_one_escalation" ON "org_budget_requests" USING btree ("parent_id") WHERE "org_budget_requests"."status"='pending' AND "org_budget_requests"."parent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "org_request_due" ON "org_budget_requests" USING btree ("org_id","status","expires_at");--> statement-breakpoint
CREATE INDEX "org_preview_expiry" ON "org_edit_previews" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "org_grant_event_once" ON "org_grant_events" USING btree ("org_id","kind","source_id");--> statement-breakpoint
CREATE INDEX "org_grant_by_epoch" ON "org_grant_events" USING btree ("org_id","budget_id","epoch");--> statement-breakpoint
CREATE UNIQUE INDEX "org_notice_once" ON "org_notices" USING btree ("org_id","org_member_id","generation","event_id","kind");--> statement-breakpoint
CREATE INDEX "org_team_limits_scope" ON "org_team_limits" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "org_link_expiry" ON "org_usage_turn_links" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "org_team_admin_live" ON "organization_team_admins" USING btree ("org_id","org_member_id","generation","team_id") WHERE "organization_team_admins"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "org_managers_by_team" ON "organization_team_admins" USING btree ("org_id","team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "org_classifier_budget_day" ON "org_classifier_budget_days" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "org_classifier_job_once" ON "org_classifier_jobs" USING btree ("operation_id","version");--> statement-breakpoint
CREATE INDEX "org_classifier_due" ON "org_classifier_jobs" USING btree ("state","due_at");--> statement-breakpoint
CREATE INDEX "org_manager_thread" ON "org_manager_answers" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "org_manager_owner" ON "org_manager_threads" USING btree ("org_id","org_member_id","generation","created_at");--> statement-breakpoint
CREATE INDEX "org_manager_expiry" ON "org_manager_threads" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "org_report_subscriber" ON "org_report_schedules" USING btree ("org_id","org_member_id","generation");--> statement-breakpoint
CREATE INDEX "org_report_due" ON "org_report_schedules" USING btree ("next_check_at");--> statement-breakpoint
CREATE UNIQUE INDEX "org_usage_published_once" ON "org_usage_classifications" USING btree ("operation_id","version");--> statement-breakpoint
CREATE INDEX "org_usage_classified" ON "org_usage_classifications" USING btree ("org_id","version");