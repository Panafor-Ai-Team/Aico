CREATE TABLE "org_analysis_fees" (
	"sample" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"member_id" text NOT NULL,
	"generation" integer NOT NULL,
	"team_id" text NOT NULL,
	"budget_id" text NOT NULL,
	"epoch" integer NOT NULL,
	"zone_version" integer NOT NULL,
	"day" date NOT NULL,
	"model" text NOT NULL,
	"micro" bigint NOT NULL,
	"log_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_analysis_positive" CHECK ("org_analysis_fees"."micro" > 0)
);
--> statement-breakpoint
ALTER TABLE "org_analysis_fees" ADD CONSTRAINT "org_analysis_fees_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_analysis_fees" ADD CONSTRAINT "org_analysis_fees_member_id_organization_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."organization_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "org_analysis_grant" ON "org_analysis_fees" USING btree ("org_id","member_id","budget_id","epoch","day");