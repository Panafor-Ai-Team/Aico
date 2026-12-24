ALTER TABLE "organizations" ALTER COLUMN "reporting_time_zone" SET DEFAULT 'Asia/Tehran';--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "reporting_time_zone_version" SET DEFAULT 1;--> statement-breakpoint
UPDATE "organizations"
SET
  "reporting_time_zone" = COALESCE("reporting_time_zone", 'Asia/Tehran'),
  "reporting_time_zone_version" = COALESCE("reporting_time_zone_version", 1)
WHERE "reporting_time_zone" IS NULL OR "reporting_time_zone_version" IS NULL;
