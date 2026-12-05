CREATE TABLE "marketing_models" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"weeks" integer NOT NULL,
	"result" jsonb NOT NULL,
	"fitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marketing_weeks" (
	"project_id" uuid NOT NULL,
	"week" date NOT NULL,
	"signups" integer NOT NULL,
	"published" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"visits" integer,
	"search_clicks" integer,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_weeks_project_id_week_pk" PRIMARY KEY("project_id","week")
);
--> statement-breakpoint
ALTER TABLE "marketing_models" ADD CONSTRAINT "marketing_models_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_weeks" ADD CONSTRAINT "marketing_weeks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;