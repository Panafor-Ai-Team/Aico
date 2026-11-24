DROP INDEX IF EXISTS "works_resource_workspace_unique";
--> statement-breakpoint
ALTER TABLE "user_memories_activities" ADD COLUMN IF NOT EXISTS "embedding_model" text;
--> statement-breakpoint
ALTER TABLE "user_memories_contexts" ADD COLUMN IF NOT EXISTS "embedding_model" text;
--> statement-breakpoint
ALTER TABLE "user_memories_experiences" ADD COLUMN IF NOT EXISTS "embedding_model" text;
--> statement-breakpoint
ALTER TABLE "user_memories_identities" ADD COLUMN IF NOT EXISTS "embedding_model" text;
--> statement-breakpoint
ALTER TABLE "user_memories_preferences" ADD COLUMN IF NOT EXISTS "embedding_model" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "works_external_workspace_owner_unique" ON "works" USING btree ("workspace_id","resource_type","resource_id","user_id") WHERE "works"."workspace_id" is not null and "works"."type" = 'external';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "works_resource_workspace_unique" ON "works" USING btree ("workspace_id","resource_type","resource_id") WHERE "works"."workspace_id" is not null and "works"."type" <> 'external';
