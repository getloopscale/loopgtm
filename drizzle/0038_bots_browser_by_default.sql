-- Every bot has its browser by default (0.8.0). The owner can still turn it off per bot.
UPDATE "bots" SET "tools" = "tools" || '["browser"]'::jsonb WHERE NOT ("tools" ? 'browser');
