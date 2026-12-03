CREATE TABLE "geo_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_id" uuid NOT NULL,
	"engine" text NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" text,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"domain_cited" boolean,
	"brand_mentioned" boolean,
	"competitors_cited" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"competitors_mentioned" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"other_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fix" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "geo_profiles" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"brand_terms" jsonb NOT NULL,
	"competitors" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"prompt" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_answers" ADD CONSTRAINT "geo_answers_prompt_id_geo_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."geo_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_profiles" ADD CONSTRAINT "geo_profiles_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_prompts" ADD CONSTRAINT "geo_prompts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_answers_prompt_idx" ON "geo_answers" USING btree ("prompt_id","asked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_prompts_project_prompt_idx" ON "geo_prompts" USING btree ("project_id","prompt");