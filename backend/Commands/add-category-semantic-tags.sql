-- Add configurable semantic tags for Categories.
-- Used by report semantics (walkability, transport, education subtypes) so
-- behavior is fully driven by configuration instead of hardcoded keywords.

ALTER TABLE "Categories"
  ADD COLUMN IF NOT EXISTS "SemanticTags" text[] NULL;

-- Optional seed values for existing standard category IDs.
-- Adjust freely in Category Manager afterwards.
UPDATE "Categories" SET "SemanticTags" = ARRAY['walkability-shops']
WHERE "Id" IN (2, 22);

UPDATE "Categories" SET "SemanticTags" = ARRAY['walkability-food']
WHERE "Id" IN (5);

UPDATE "Categories" SET "SemanticTags" = ARRAY['transport', 'walkability-transit']
WHERE "Id" IN (19);

UPDATE "Categories" SET "SemanticTags" = ARRAY['education', 'walkability-edu', 'education-primary']
WHERE "Id" IN (24);

UPDATE "Categories" SET "SemanticTags" = ARRAY['walkability-health']
WHERE "Id" IN (13, 16);

UPDATE "Categories" SET "SemanticTags" = ARRAY['green', 'walkability-parks']
WHERE "Id" IN (15, 26, 32);

-- Risk families (optional semantic grouping for report text).
UPDATE "Categories" SET "SemanticTags" = ARRAY['risk-natural-hazards']
WHERE "Id" IN (20);

UPDATE "Categories" SET "SemanticTags" = ARRAY['risk-noise']
WHERE "Id" IN (27);

UPDATE "Categories" SET "SemanticTags" = ARRAY['risk-waste']
WHERE "Id" IN (30);

UPDATE "Categories" SET "SemanticTags" = ARRAY['risk-prison']
WHERE "Id" IN (31);

