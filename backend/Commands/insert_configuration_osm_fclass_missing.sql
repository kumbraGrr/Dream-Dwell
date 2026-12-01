-- =============================================================================
-- Configuration: add missing POI_fresh fclass → CategoryId (Google/OSM-style fclass)
-- =============================================================================
-- Based on backup Configuration.csv — skips what you already cover:
--   • Pharmacies / medical POI: row 57 (POI_fresh → 13) + tables Pharmacies, Medical_*, row 61 → 16
--   • Schools: ElementarySchool, High_school, Kindergarden → 24 (dedicated tables)
--   • Shops, banks, post, food, nightlife, hotels, museums/arts, parks, laundry, sport polygons, etc.
--
-- New rows start at Id 99. Adjust Ids if they collide with your DB.
-- If CategoryId has a UNIQUE index in your DB (unusual with your CSV), drop it first or merge TypeValues instead.
-- =============================================================================

BEGIN;

INSERT INTO "Configuration" (
    "Id",
    "TableName",
    "TypeColumn",
    "ColumnNames",
    "ColumnDisplayNames",
    "GeomType",
    "TypeValues",
    "CategoryId",
    "IconId",
    "Color",
    "ShowToClient",
    "OnlyCountWhenContainsLocation",
    "AnalysisRadiusMeters",
    "NoteWhenContainsLocation",
    "NoteWhenNotContainsLocation",
    "IncludeInTotals"
) VALUES
-- Id 1 — Cultural & Historical (monuments / heritage; museums stay on your Id 55 → 12)
(
    99,
    'POI_fresh',
    'fclass',
    ARRAY['name']::varchar[],
    ARRAY['Naziv']::varchar[],
    'Point',
    ARRAY[
        'monument',
        'historic',
        'castle',
        'ruins',
        'archaeological_site',
        'memorial',
        'heritage',
        'chapel',
        'historic_site',
        'historical_landmark',
        'archaeological_excavation',
        'battlefield',
        'fort'
    ]::text[],
    1,
    NULL,
    NULL,
    true,
    false,
    NULL,
    NULL,
    NULL,
    true
),
-- Id 6 — Community & Social Services (new category)
(
    100,
    'POI_fresh',
    'fclass',
    ARRAY['name']::varchar[],
    ARRAY['Naziv']::varchar[],
    'Point',
    ARRAY[
        'community_center',
        'community_centre',
        'food_bank',
        'shelter',
        'social_services',
        'ngo',
        'association'
    ]::text[],
    6,
    NULL,
    NULL,
    true,
    false,
    NULL,
    NULL,
    NULL,
    true
),
-- Id 21 — Tourism & Visitor Services (new category)
(
    101,
    'POI_fresh',
    'fclass',
    ARRAY['name']::varchar[],
    ARRAY['Naziv']::varchar[],
    'Point',
    ARRAY[
        'visitor_center',
        'visitor_centre',
        'tourist_information',
        'tourist_information_center',
        'information_center',
        'information_centre'
    ]::text[],
    21,
    NULL,
    NULL,
    true,
    false,
    NULL,
    NULL,
    NULL,
    true
),
-- Id 8 — Recycling (optional POI layer; you already have reciklazna_dvorista table → 8)
(
    102,
    'POI_fresh',
    'fclass',
    ARRAY['name']::varchar[],
    ARRAY['Naziv']::varchar[],
    'Point',
    ARRAY[
        'recycling_center',
        'recycling_drop_off',
        'waste_disposal',
        'container'
    ]::text[],
    8,
    NULL,
    NULL,
    true,
    false,
    NULL,
    NULL,
    NULL,
    true
),
-- Id 14 — Personal Services (non-retail: avoid duplicating shop beauty_* from Id 44 → 2)
(
    103,
    'POI_fresh',
    'fclass',
    ARRAY['name']::varchar[],
    ARRAY['Naziv']::varchar[],
    'Point',
    ARRAY[
        'day_spa',
        'tanning_salon',
        'massage_therapist',
        'reflexologist',
        'nail_salon',
        'hair_salon',
        'barber_shop'
    ]::text[],
    14,
    NULL,
    NULL,
    true,
    false,
    NULL,
    NULL,
    NULL,
    true
)
ON CONFLICT ("Id") DO UPDATE SET
    "TableName" = EXCLUDED."TableName",
    "TypeColumn" = EXCLUDED."TypeColumn",
    "ColumnNames" = EXCLUDED."ColumnNames",
    "ColumnDisplayNames" = EXCLUDED."ColumnDisplayNames",
    "GeomType" = EXCLUDED."GeomType",
    "TypeValues" = EXCLUDED."TypeValues",
    "CategoryId" = EXCLUDED."CategoryId",
    "IconId" = EXCLUDED."IconId",
    "Color" = EXCLUDED."Color",
    "ShowToClient" = EXCLUDED."ShowToClient",
    "OnlyCountWhenContainsLocation" = EXCLUDED."OnlyCountWhenContainsLocation",
    "AnalysisRadiusMeters" = EXCLUDED."AnalysisRadiusMeters",
    "NoteWhenContainsLocation" = EXCLUDED."NoteWhenContainsLocation",
    "NoteWhenNotContainsLocation" = EXCLUDED."NoteWhenNotContainsLocation",
    "IncludeInTotals" = EXCLUDED."IncludeInTotals";

SELECT setval(
    pg_get_serial_sequence('"Configuration"', 'Id'),
    GREATEST((SELECT COALESCE(MAX("Id"), 1) FROM "Configuration"), 1)
);

COMMIT;

-- -----------------------------------------------------------------------------
-- Optional: transit fclass (bus_stop, subway_station) — overlaps Tram_stops / Bus_station_zet / Railway
-- Uncomment ONLY if you want OSM/Google points in POI_fresh in addition to dedicated layers.
-- -----------------------------------------------------------------------------
/*
INSERT INTO "Configuration" (
    "Id", "TableName", "TypeColumn", "ColumnNames", "ColumnDisplayNames",
    "GeomType", "TypeValues", "CategoryId", "IconId", "Color", "ShowToClient",
    "OnlyCountWhenContainsLocation", "AnalysisRadiusMeters",
    "NoteWhenContainsLocation", "NoteWhenNotContainsLocation", "IncludeInTotals"
) VALUES (
    104,
    'POI_fresh',
    'fclass',
    ARRAY['name']::varchar[],
    ARRAY['Naziv']::varchar[],
    'Point',
    ARRAY['bus_stop', 'transit_station', 'subway_station', 'light_rail_station', 'train_station']::text[],
    19,
    NULL,
    NULL,
    true,
    false,
    NULL,
    NULL,
    NULL,
    true
);
*/
