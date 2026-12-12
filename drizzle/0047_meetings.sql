CREATE TABLE "meeting_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"title" text NOT NULL,
	"owner_handle" text NOT NULL,
	"baseline_fact" text NOT NULL,
	"baseline_value" double precision NOT NULL,
	"metric_label" text NOT NULL,
	"unit" text NOT NULL,
	"lower_is_better" boolean NOT NULL,
	"target_value" double precision NOT NULL,
	"deadline_days" integer NOT NULL,
	"deadline_at" timestamp with time zone,
	"impact" integer NOT NULL,
	"confidence" integer NOT NULL,
	"ease" integer NOT NULL,
	"ice" real NOT NULL,
	"kickoff" jsonb NOT NULL,
	"rationale_template" text NOT NULL,
	"cited" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_ideas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"draft_id" uuid,
	"state" text NOT NULL,
	"state_reason" text,
	"started_at" timestamp with time zone,
	"job_id" text,
	"tracker" jsonb,
	"current_value" double precision,
	"current_read_at" timestamp with time zone,
	"outcome" text,
	"outcome_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_facts" (
	"meeting_id" uuid NOT NULL,
	"id" text NOT NULL,
	"ref" text NOT NULL,
	"at" text NOT NULL,
	"column" text NOT NULL,
	"label" text NOT NULL,
	"value" double precision NOT NULL,
	"unit" text NOT NULL,
	"signed" boolean NOT NULL,
	"lower_is_better" boolean NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"source" text NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"stale" boolean NOT NULL,
	"trackable" boolean NOT NULL,
	CONSTRAINT "meeting_facts_meeting_id_id_pk" PRIMARY KEY("meeting_id","id")
);
--> statement-breakpoint
CREATE TABLE "meeting_participants" (
	"meeting_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"bot_id" uuid,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "meeting_participants_meeting_id_handle_pk" PRIMARY KEY("meeting_id","handle")
);
--> statement-breakpoint
CREATE TABLE "meeting_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"origin" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"handle" text NOT NULL,
	"state" text NOT NULL,
	"template" text,
	"payload" jsonb,
	"cited" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"model" text,
	"cost" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"agenda" text NOT NULL,
	"convener" text NOT NULL,
	"trigger" text NOT NULL,
	"trigger_key" text,
	"requested_by" text NOT NULL,
	"context" text,
	"origin" jsonb NOT NULL,
	"language" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"call_budget" integer NOT NULL,
	"calls_used" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"cost_unknown" boolean DEFAULT false NOT NULL,
	"summary_template" text,
	"pack_missing" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD CONSTRAINT "meeting_actions_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD CONSTRAINT "meeting_actions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD CONSTRAINT "meeting_actions_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_facts" ADD CONSTRAINT "meeting_facts_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_participants" ADD CONSTRAINT "meeting_participants_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_participants" ADD CONSTRAINT "meeting_participants_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_results" ADD CONSTRAINT "meeting_results_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_turns" ADD CONSTRAINT "meeting_turns_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_actions_rank_idx" ON "meeting_actions" USING btree ("meeting_id","rank");--> statement-breakpoint
CREATE INDEX "meeting_actions_project_idx" ON "meeting_actions" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "meeting_actions_deadline_idx" ON "meeting_actions" USING btree ("state","deadline_at");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_actions_draft_idx" ON "meeting_actions" USING btree ("draft_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_results_ref_idx" ON "meeting_results" USING btree ("meeting_id","ref");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_turns_round_idx" ON "meeting_turns" USING btree ("meeting_id","round","handle");--> statement-breakpoint
CREATE INDEX "meetings_project_idx" ON "meetings" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_active_idx" ON "meetings" USING btree ("project_id") WHERE "meetings"."state" in ('queued', 'preparing', 'running', 'synthesizing');--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_trigger_idx" ON "meetings" USING btree ("project_id","trigger_key") WHERE "meetings"."trigger_key" is not null;--> statement-breakpoint
CREATE INDEX "meetings_cap_idx" ON "meetings" USING btree ("project_id","trigger","created_at");