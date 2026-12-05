CREATE TABLE "bots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"stage" text NOT NULL,
	"role" text NOT NULL,
	"voice" text NOT NULL,
	"instructions" text NOT NULL,
	"tools" jsonb NOT NULL,
	"tasks" jsonb NOT NULL,
	"preset" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bots" ADD CONSTRAINT "bots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bots_handle_idx" ON "bots" USING btree ("project_id","handle");