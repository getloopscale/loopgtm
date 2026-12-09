CREATE TABLE "bot_approvals" (
	"approval_id" text PRIMARY KEY NOT NULL,
	"bot_id" uuid NOT NULL,
	"session_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"input" jsonb NOT NULL,
	"channel" text NOT NULL,
	"chat_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bot_approvals" ADD CONSTRAINT "bot_approvals_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_approvals_bot_idx" ON "bot_approvals" USING btree ("bot_id");