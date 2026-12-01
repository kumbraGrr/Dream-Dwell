-- =============================================================================
-- Set OverridesGenericFclasses on dedicated configuration tables
-- =============================================================================
-- When a dedicated table (e.g. ElementarySchool, Kindergarden) has
-- OverridesGenericFclasses set, the backend suppresses matching fclass
-- entries from generic tables (POI_fresh, POI_point) so the same amenity
-- doesn't appear twice (once from the dedicated table, once from OSM).
--
-- Without this, the DOCX/PDF report shows duplicates like:
--   BUKOVAC | 285 m   (from Kindergarden table)
--   BUKOVAC | 285 m   (from POI_fresh with fclass=kindergarten)
-- =============================================================================

BEGIN;

-- ── Education (CategoryId 24): dedicated tables claim OSM school/kindergarten fclasses ──
UPDATE "Configuration"
SET "OverridesGenericFclasses" = ARRAY[
    'kindergarten',
    'school',
    'college',
    'university',
    'research_institute',
    'driving_school',
    'language_school',
    'music_school',
    'dancing_school'
]::text[]
WHERE "TableName" IN ('ElementarySchool', 'High_school', 'Kindergarden')
  AND ("OverridesGenericFclasses" IS NULL OR "OverridesGenericFclasses" = '{}');

-- ── Medical (CategoryId 13/16): dedicated tables claim OSM medical fclasses ──
-- Uncomment if you also see duplicates for hospitals/clinics/pharmacies:
/*
UPDATE "Configuration"
SET "OverridesGenericFclasses" = ARRAY[
    'hospital',
    'clinic',
    'doctors',
    'dentist',
    'pharmacy',
    'veterinary',
    'health_centre',
    'health_center',
    'nursing_home'
]::text[]
WHERE "TableName" IN ('Medical_buildings', 'Medical_center', 'Pharmacies')
  AND ("OverridesGenericFclasses" IS NULL OR "OverridesGenericFclasses" = '{}');
*/

-- ── Police / Fire (CategoryId 18): dedicated tables claim OSM emergency fclasses ──
-- Uncomment if you also see duplicates for emergency services:
/*
UPDATE "Configuration"
SET "OverridesGenericFclasses" = ARRAY[
    'police',
    'fire_station'
]::text[]
WHERE "TableName" IN ('Police_stations', 'Fire_stations')
  AND ("OverridesGenericFclasses" IS NULL OR "OverridesGenericFclasses" = '{}');
*/

-- Verify
SELECT "Id", "TableName", "CategoryId", "OverridesGenericFclasses"
FROM "Configuration"
WHERE "OverridesGenericFclasses" IS NOT NULL AND "OverridesGenericFclasses" != '{}';

COMMIT;
