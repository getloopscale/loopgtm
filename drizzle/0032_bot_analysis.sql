CREATE TABLE "analysis_charts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"bot_message_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"spec" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analysis_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"bot_message_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"query" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bot_messages" ADD COLUMN "analysis" jsonb;--> statement-breakpoint
ALTER TABLE "analysis_charts" ADD CONSTRAINT "analysis_charts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_charts" ADD CONSTRAINT "analysis_charts_bot_message_id_bot_messages_id_fk" FOREIGN KEY ("bot_message_id") REFERENCES "public"."bot_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_bot_message_id_bot_messages_id_fk" FOREIGN KEY ("bot_message_id") REFERENCES "public"."bot_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "analysis_charts_message_ref_idx" ON "analysis_charts" USING btree ("bot_message_id","ref");--> statement-breakpoint
CREATE UNIQUE INDEX "analysis_results_message_ref_idx" ON "analysis_results" USING btree ("bot_message_id","ref");