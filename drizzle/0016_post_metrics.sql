CREATE TABLE "post_metrics" (
	"draft_id" uuid NOT NULL,
	"day" date NOT NULL,
	"impressions" integer,
	"likes" integer,
	"replies" integer,
	"reposts" integer,
	"quotes" integer,
	"bookmarks" integer,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_metrics_draft_id_day_pk" PRIMARY KEY("draft_id","day")
);
--> statement-breakpoint
ALTER TABLE "post_metrics" ADD CONSTRAINT "post_metrics_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;