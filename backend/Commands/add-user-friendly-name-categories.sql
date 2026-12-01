-- Optional: run if EF migration not applied. Public label for category; when null, Name is used in UI.
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "UserFriendlyName" character varying(500) NULL;
