-- Hidden per-user credit bucket reserved exclusively for Panayar (Inbox guide
-- and onboarding helper). Isolated from personal `user_wallets` and org budgets.
CREATE TABLE IF NOT EXISTS "panayar_wallets" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"raw_capacity_micro_usd" bigint DEFAULT 0 NOT NULL,
	"raw_used_micro_usd" bigint DEFAULT 0 NOT NULL,
	"raw_held_micro_usd" bigint DEFAULT 0 NOT NULL,
	"open_holds" integer DEFAULT 0 NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"max_requests" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "panayar_wallets" ADD CONSTRAINT "panayar_wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "panayar_wallets_user_id_uidx" ON "panayar_wallets" USING btree ("user_id");
