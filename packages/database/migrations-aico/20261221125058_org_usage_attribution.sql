CREATE TABLE "org_usage_events" (
	"operation_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"org_member_id" text NOT NULL,
	"authorized_at" timestamp with time zone NOT NULL,
	"reporting_date" date,
	"reporting_time_zone_version" integer,
	"team_id" text,
	"team_name" text,
	"member_generation" integer NOT NULL,
	"assistant_id" text,
	"assistant_version" integer,
	"work_category" text,
	"requested_model_id" text,
	"auto_selected" boolean,
	"budget_id" text NOT NULL,
	"budget_epoch" integer NOT NULL,
	"operation" text NOT NULL,
	"completed_at" timestamp with time zone,
	"outcome" text,
	"resolved_model_id" text,
	"mode" text NOT NULL,
	"hold_id" text,
	"usage_log_id" text
);
--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "authorized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "reporting_date" date;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "reporting_time_zone_version" integer;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "team_id" text;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "team_name" text;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "member_generation" integer;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "assistant_id" text;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "assistant_version" integer;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "work_category" text;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "requested_model_id" text;--> statement-breakpoint
ALTER TABLE "usage_holds" ADD COLUMN "auto_selected" boolean;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "authorized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "reporting_date" date;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "reporting_time_zone_version" integer;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "team_id" text;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "team_name" text;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "member_generation" integer;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "assistant_id" text;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "assistant_version" integer;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "work_category" text;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "requested_model_id" text;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "auto_selected" boolean;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "budget_id" text;--> statement-breakpoint
ALTER TABLE "usage_logs" ADD COLUMN "budget_epoch" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "org_usage_events_hold_uidx" ON "org_usage_events" USING btree ("hold_id");--> statement-breakpoint
CREATE UNIQUE INDEX "org_usage_events_log_uidx" ON "org_usage_events" USING btree ("usage_log_id");--> statement-breakpoint
CREATE INDEX "org_usage_events_team_day_idx" ON "org_usage_events" USING btree ("org_id","team_id","reporting_date");--> statement-breakpoint
CREATE INDEX "org_usage_events_member_day_idx" ON "org_usage_events" USING btree ("org_id","org_member_id","reporting_date");--> statement-breakpoint
CREATE INDEX "org_usage_events_day_idx" ON "org_usage_events" USING btree ("org_id","reporting_date");