-- The preset Scout gains the read_news tool, so it can read the news its own task collects.
-- Only a preset Scout that does not have it yet changes; a team created after this has it already.
UPDATE "bots"
SET "tools" = "tools" || '["read_news"]'::jsonb, "updated_at" = now()
WHERE "handle" = 'scout' AND "preset" = true AND NOT ("tools" ? 'read_news');
