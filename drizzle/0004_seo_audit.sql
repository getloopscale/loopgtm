CREATE TABLE "audit_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"page_url" text NOT NULL,
	"kind" text NOT NULL,
	"detail" text NOT NULL,
	"fix" text NOT NULL,
	"pull_request_url" text
);
--> statement-breakpoint
CREATE TABLE "audit_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"pages" integer,
	"links_checked" integer,
	"links_skipped" integer,
	"links_unverified" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"speed_note" text,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "page_speed_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"url" text NOT NULL,
	"strategy" text DEFAULT 'mobile' NOT NULL,
	"performance" integer,
	"accessibility" integer,
	"best_practices" integer,
	"seo" integer,
	"lcp_ms" integer,
	"cls" real,
	"tbt_ms" integer,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_runs" ADD CONSTRAINT "audit_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_speed_results" ADD CONSTRAINT "page_speed_results_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_findings_run_idx" ON "audit_findings" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "audit_runs_project_idx" ON "audit_runs" USING btree ("project_id","started_at");--> statement-breakpoint
CREATE INDEX "page_speed_run_idx" ON "page_speed_results" USING btree ("run_id");