ALTER TABLE "drafts" ADD COLUMN "slack_channel_id" text;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "slack_ts" text;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "slack_shown" text;--> statement-breakpoint
ALTER TABLE "slack_workspaces" ADD COLUMN "publish_channel_id" text;