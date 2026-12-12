-- The preset visual bot (Pixel) reads the brand kit and proposes changes to it (0.21.0). A proposal
-- only files an approval card; the kit changes when the owner approves it. Other bots get the tools
-- from the owner, on the bot's page.
UPDATE "bots" SET "tools" = "tools" || '["read_brand"]'::jsonb WHERE "preset" AND "stage" = 'visual' AND NOT ("tools" ? 'read_brand');--> statement-breakpoint
UPDATE "bots" SET "tools" = "tools" || '["propose_brand_change"]'::jsonb WHERE "preset" AND "stage" = 'visual' AND NOT ("tools" ? 'propose_brand_change');
