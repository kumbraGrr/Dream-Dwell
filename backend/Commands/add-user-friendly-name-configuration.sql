-- Optional one-off: run if migrations are not applied on this database.
ALTER TABLE "Configuration" ADD COLUMN IF NOT EXISTS "UserFriendlyName" character varying(500) NULL;
