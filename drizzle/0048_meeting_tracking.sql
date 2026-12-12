CREATE TABLE "meeting_action_readings" (
	"action_id" uuid NOT NULL,
	"day" date NOT NULL,
	"value" double precision NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_action_readings_action_id_day_pk" PRIMARY KEY("action_id","day")
);
--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD COLUMN "outcome_reason" text;--> statement-breakpoint
ALTER TABLE "meeting_action_readings" ADD CONSTRAINT "meeting_action_readings_action_id_meeting_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."meeting_actions"("id") ON DELETE cascade ON UPDATE no action;