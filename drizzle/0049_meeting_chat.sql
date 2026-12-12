CREATE TABLE "meeting_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"text" text NOT NULL,
	"mentions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answer_claimed_at" timestamp with time zone,
	"answer_turn" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "meeting_turns_round_idx";--> statement-breakpoint
ALTER TABLE "meeting_turns" ADD COLUMN "message_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "questions_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "dismissed_ideas" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "end_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD CONSTRAINT "meeting_messages_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD CONSTRAINT "meeting_messages_answer_turn_meeting_turns_id_fk" FOREIGN KEY ("answer_turn") REFERENCES "public"."meeting_turns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_messages_meeting_idx" ON "meeting_messages" USING btree ("meeting_id","created_at");--> statement-breakpoint
ALTER TABLE "meeting_turns" ADD CONSTRAINT "meeting_turns_message_id_meeting_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."meeting_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_turns_message_idx" ON "meeting_turns" USING btree ("message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_turns_round_idx" ON "meeting_turns" USING btree ("meeting_id","round","handle") WHERE "meeting_turns"."message_id" is null;