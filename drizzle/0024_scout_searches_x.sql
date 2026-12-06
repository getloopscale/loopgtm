-- The preset Scout gains the search_x tool, so it reads what people say on X through xAI.
-- Only a preset Scout that does not have it yet changes; a team created after this has it already.
UPDATE "bots"
SET "tools" = "tools" || '["search_x"]'::jsonb, "updated_at" = now()
WHERE "handle" = 'scout' AND "preset" = true AND NOT ("tools" ? 'search_x');
