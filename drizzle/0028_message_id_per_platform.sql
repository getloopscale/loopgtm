ALTER TABLE "bot_messages" RENAME COLUMN "telegram_message_id" TO "platform_message_id";--> statement-breakpoint
ALTER TABLE "bot_messages" ALTER COLUMN "platform_message_id" SET DATA TYPE text USING "platform_message_id"::text;--> statement-breakpoint
DROP INDEX "bot_messages_chat_idx";--> statement-breakpoint
CREATE INDEX "bot_messages_chat_idx" ON "bot_messages" USING btree ("chat_key","platform_message_id");