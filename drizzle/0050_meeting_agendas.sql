ALTER TABLE "meetings" ADD COLUMN "launch_date" date;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "documents" jsonb DEFAULT '[]'::jsonb NOT NULL;