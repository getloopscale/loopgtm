-- Every preset bot can call a meeting it leads (0.29.0). A meeting only reads numbers and files
-- approval cards; nothing starts until the owner approves a card. Bots the owner created get the
-- tool from the owner, on the bot's page.
UPDATE "bots" SET "tools" = "tools" || '["call_meeting"]'::jsonb WHERE "preset" AND NOT ("tools" ? 'call_meeting');
