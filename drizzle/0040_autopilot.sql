ALTER TABLE "drafts" ADD COLUMN "slack_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "slack_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "autopilot" boolean DEFAULT false NOT NULL;