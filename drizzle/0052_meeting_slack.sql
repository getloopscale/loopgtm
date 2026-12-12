-- A meeting can be mirrored in a Slack thread (PR 5 of the meeting room): the thread it posts in,
-- the key of each message it posted there, and the Slack message an owner message came from.
CREATE TABLE "meeting_slack_posts" (
	"key" text PRIMARY KEY NOT NULL,
	"meeting_id" uuid NOT NULL,
	"ts" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD COLUMN "source_key" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "slack_thread" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_slack_posts" ADD CONSTRAINT "meeting_slack_posts_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_messages_source_idx" ON "meeting_messages" USING btree ("meeting_id","source_key") WHERE "meeting_messages"."source_key" is not null;