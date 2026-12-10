CREATE TABLE "github_referrers" (
	"repo_id" uuid NOT NULL,
	"day" date NOT NULL,
	"referrer" text NOT NULL,
	"views" integer NOT NULL,
	"viewers" integer NOT NULL,
	CONSTRAINT "github_referrers_repo_id_day_referrer_pk" PRIMARY KEY("repo_id","day","referrer")
);
--> statement-breakpoint
CREATE TABLE "github_releases" (
	"repo_id" uuid NOT NULL,
	"release_id" bigint NOT NULL,
	"tag" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"drafted_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "github_releases_repo_id_release_id_pk" PRIMARY KEY("repo_id","release_id")
);
--> statement-breakpoint
CREATE TABLE "github_repo_days" (
	"repo_id" uuid NOT NULL,
	"day" date NOT NULL,
	"stars" integer,
	"forks" integer,
	"views" integer,
	"viewers" integer,
	"clones" integer,
	"cloners" integer,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_repo_days_repo_id_day_pk" PRIMARY KEY("repo_id","day")
);
--> statement-breakpoint
CREATE TABLE "github_repos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"traffic_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "github_referrers" ADD CONSTRAINT "github_referrers_repo_id_github_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."github_repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_releases" ADD CONSTRAINT "github_releases_repo_id_github_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."github_repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_repo_days" ADD CONSTRAINT "github_repo_days_repo_id_github_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."github_repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_repos" ADD CONSTRAINT "github_repos_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "github_repos_project_name_idx" ON "github_repos" USING btree ("project_id","full_name");