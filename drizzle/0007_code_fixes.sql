CREATE TABLE "code_fixes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid NOT NULL,
	"state" text DEFAULT 'working' NOT NULL,
	"summary" text,
	"pull_request_url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "geo_answers" ADD COLUMN "pull_request_url" text;--> statement-breakpoint
ALTER TABLE "code_fixes" ADD CONSTRAINT "code_fixes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "code_fixes_source_idx" ON "code_fixes" USING btree ("source","source_id");