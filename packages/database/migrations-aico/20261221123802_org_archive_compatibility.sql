ALTER TABLE "organization_invites" ADD COLUMN "target_team_id" text;--> statement-breakpoint
ALTER TABLE "organization_members" ADD COLUMN "membership_generation" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_teams" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_teams" ADD COLUMN "archived_by_member_id" text;--> statement-breakpoint
ALTER TABLE "organization_teams" ADD COLUMN "archived_into_team_id" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "reporting_time_zone" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "reporting_time_zone_version" integer;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "privacy_notice_version" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "alert_settings" jsonb;