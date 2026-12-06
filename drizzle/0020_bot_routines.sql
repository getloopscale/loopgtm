CREATE TABLE "bot_routine_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"routine_id" uuid NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"trigger" text DEFAULT 'schedule' NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"result" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bot_routines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"instruction" text NOT NULL,
	"schedule" text NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_fired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bot_routine_runs" ADD CONSTRAINT "bot_routine_runs_routine_id_bot_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."bot_routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_routines" ADD CONSTRAINT "bot_routines_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bot_routine_runs_fire_idx" ON "bot_routine_runs" USING btree ("routine_id","scheduled_for");--> statement-breakpoint
CREATE INDEX "bot_routine_runs_recent_idx" ON "bot_routine_runs" USING btree ("routine_id","scheduled_for");--> statement-breakpoint
CREATE INDEX "bot_routines_bot_idx" ON "bot_routines" USING btree ("bot_id");