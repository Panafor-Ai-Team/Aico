DROP INDEX IF EXISTS "works_resource_workspace_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "works_resource_workspace_unique" ON "works" ("workspace_id","resource_type","resource_id") WHERE "workspace_id" IS NOT NULL AND "type" <> 'external';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "works_external_workspace_owner_unique" ON "works" ("workspace_id","resource_type","resource_id","user_id") WHERE "workspace_id" IS NOT NULL AND "type" = 'external';
