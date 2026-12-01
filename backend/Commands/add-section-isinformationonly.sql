-- Matches EF migration 20260414120000_AddSectionAndInfoOnlyFields.
-- Run against your PostgreSQL DB if GET /Configuration fails with:
--   column c.Section does not exist (42703)

-- Section: free-text grouping label for Details UI (nullable)
ALTER TABLE "Categories"
ADD COLUMN IF NOT EXISTS "Section" text;

-- Information-only: data shown on map/details but excluded from location score
ALTER TABLE "Configuration"
ADD COLUMN IF NOT EXISTS "IsInformationOnly" boolean NOT NULL DEFAULT false;

-- Optional: verify
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'Categories'
  AND column_name = 'Section';

SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'Configuration'
  AND column_name = 'IsInformationOnly';
