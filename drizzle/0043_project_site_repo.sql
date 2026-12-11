ALTER TABLE "projects" ADD COLUMN "site_repo_owner" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "site_repo_name" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "site_repo_base" text DEFAULT 'workspace';