-- The preset visual bot (Pixel) proposes new cover symbols as shapes. A proposal only files an
-- approval card; the symbol joins the kit when the owner approves it. Other bots get the tool from
-- the owner, on the bot's page.
UPDATE "bots" SET "tools" = "tools" || '["propose_symbol"]'::jsonb WHERE "preset" AND "stage" = 'visual' AND NOT ("tools" ? 'propose_symbol');
