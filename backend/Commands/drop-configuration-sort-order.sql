-- Optional: remove SortOrder if you added it earlier (app now sorts configs on the client only).

ALTER TABLE "Configuration" DROP COLUMN IF EXISTS "SortOrder";
