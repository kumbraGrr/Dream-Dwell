-- =============================================================================
-- Categories: restore from backup CSV + apply tuned scoring (calculate-from-data)
-- =============================================================================
-- Source names/flags/ReferenceAccessibilityA/TopNPois: backup\Categories.csv
-- Adds missing Ids 6 & 21 (not in old CSV). Renames several categories for clarity.
-- Score tuning: categories-scoring-recommendations-and-update.sql (Ids 1–33) +
--   tuned defaults for new 6 & 21. Id 34 (landslide) is not overwritten by tuning.
--
-- Run against PostgreSQL. Safe to re-run (upsert + idempotent updates).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1) Upsert all rows from Categories.csv (DreamDwell\backup\Categories.csv)
-- -----------------------------------------------------------------------------

INSERT INTO "Categories" (
    "Id",
    "Name",
    "DefaultWeight",
    "CountWeight",
    "DistanceWeight",
    "IsNegative",
    "NoPresentWeight",
    "UseAreaScoring",
    "MaxExpectedArea",
    "OnlyCountWhenContainsLocation",
    "NoteWhenContainsLocation",
    "NoteWhenNotContainsLocation",
    "DistanceDecayFactorKm",
    "CountSaturationK",
    "TotalScoreWeight",
    "NegativeImpactMaxDistanceKm",
    "TopNPois",
    "ReferenceAccessibilityA"
) VALUES
    (1, 'Cultural and Historical Sites', 2, 0.5, 0.3, false, 0, false, NULL, false, NULL, NULL, 1.5, 0.2, 2, NULL, 5, 5),
    (2, 'Shops and Commercial Buildings', 7, 1.5, 0.7, false, 1.2, false, NULL, false, NULL, NULL, 0.8, 0.3, 7, NULL, 10, 3.5),
    (3, 'ATMs and Banks', 2, 0.5, 0.5, false, 0.3, false, NULL, false, NULL, NULL, 0.8, 0.5, 2, NULL, 5, 3),
    (4, 'Public Services', 3, 1, 0.8, false, 0.3, false, NULL, false, NULL, NULL, 2, 0.3, 3, NULL, 5, 3),
    (5, 'Restaurants and Cafes', 5, 2, 0.6, false, 0.8, false, NULL, false, NULL, NULL, 0.7, 0.2, 5, NULL, 10, 4),
    (6, 'Community & Social Services', 2, 0.6, 0.4, false, 0.2, false, NULL, false, NULL, NULL, 1.2, 0.3, 2, NULL, 5, 4),
    (7, 'Nightlife & Entertainment', 2, 0.5, 0.3, false, 0, false, NULL, false, NULL, NULL, 1, 0.3, 2, NULL, 10, 5.5),
    (8, 'Recycling Services', 1.5, 0.5, 0.3, false, 0, false, NULL, false, NULL, NULL, 1, 0.3, 1.5, NULL, 5, 4.5),
    (9, 'Recreational Facilities', 5, 1.5, 0.7, false, 1, false, NULL, false, NULL, NULL, 1.2, 0.4, 5, NULL, 5, 3.5),
    (10, 'Laundry Services', 0.5, 0.5, 0.3, false, 0, false, NULL, false, NULL, NULL, 1, 0.5, 0.5, NULL, 5, 4.5),
    (11, 'Accommodation', 0.5, 0.1, 0.3, false, 0, false, NULL, false, NULL, NULL, 2, 0.3, 0.5, NULL, 5, 5.5),
    (12, 'Arts & Culture', 3, 1, 0.5, false, 0.3, false, NULL, false, NULL, NULL, 1.5, 0.3, 3, NULL, 5, 5),
    (13, 'Health & Medical', 7, 0.5, 0.3, false, 1, false, NULL, false, NULL, NULL, 2, 0.3, 7, NULL, 3, 3),
    (14, 'Personal Services', 1, 0.7, 0.4, false, 0, false, NULL, false, NULL, NULL, 0.8, 0.4, 1, NULL, 5, 4),
    (15, 'Outdoors & Parks', 8, 1.2, 0.7, false, 1.2, false, NULL, false, NULL, NULL, 1, 0.4, 8, NULL, 5, 3.5),
    (16, 'Medical Services', 5, 1, 0.6, false, 1, false, NULL, false, NULL, NULL, 1.5, 0.6, 5, NULL, 3, 3),
    (17, 'Emergency Services', 4, 0.5, 0.3, false, 0.5, false, NULL, false, NULL, NULL, 3, 0.3, 4, NULL, 2, 2.5),
    (18, 'Parking & Electric Charging', 0, 0, 0, false, 0, false, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, 5, 3.5),
    (19, 'Public Transportation', 9, 1.5, 0.9, false, 1.25, false, NULL, false, NULL, NULL, 0.5, 0.8, 9, NULL, 5, 2),
    (20, 'Natural Hazards', 8, 0.5, 0.6, true, 0, false, NULL, false, NULL, NULL, 2, 0.3, 8, NULL, 1, 1.5),
    (21, 'Tourism & Visitor Services', 2, 0.5, 0.3, false, 0, false, NULL, false, NULL, NULL, 1.5, 0.3, 2, NULL, 5, 5),
    (22, 'Markets and Commercial Spaces', 3, 1, 0.3, false, 0.3, false, NULL, false, NULL, NULL, 1, 0.3, 3, NULL, 5, 4),
    (23, 'Religious & Spiritual Sites', 1, 0.7, 0.3, false, 0, false, NULL, false, NULL, NULL, 2, 0.3, 1, NULL, 3, 5.5),
    (24, 'Educational Institutions', 8, 1.5, 0.8, false, 1.25, false, NULL, false, NULL, NULL, 1.5, 0.7, 8, NULL, 3, 2.5),
    (25, 'Gas Stations', 0.5, 0.3, 0.3, false, 0, false, NULL, false, NULL, NULL, 2, 0.4, 0.5, NULL, 3, 4),
    (26, 'Sports & Recreation', 5, 1.5, 0.7, false, 1, false, NULL, false, NULL, NULL, 1.2, 0.4, 5, NULL, 5, 3.5),
    (27, 'Traffic Noise', 6, 0.5, 1, true, 0, false, NULL, false, NULL, NULL, 0.3, 0.5, 6, NULL, 1, 1.5),
    (28, 'Planning & Environmental Restrictions', 0, 0, 0, false, 0, false, NULL, true, NULL, NULL, NULL, NULL, NULL, NULL, 1, 3),
    (29, 'Planning Placeholder', 0, 0, 0, false, 0, false, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, 1, 3),
    (30, 'Waste Management Facilities', 6, 0.5, 1, true, 0, false, NULL, false, NULL, NULL, 1.5, 0.7, 6, NULL, 1, 2),
    (31, 'Prisons', 5, 0.3, 0.5, true, 0, false, NULL, false, NULL, NULL, 3, 0.3, 5, NULL, 1, 2),
    (32, 'National & Forest Parks', 0, 0, 0, false, 0, false, NULL, true, NULL, NULL, NULL, NULL, NULL, NULL, 1, 4),
    (33, 'Administrative', 0, 0, 0, false, 0, false, NULL, true, 'Lokacija pripada naselju', NULL, NULL, NULL, NULL, NULL, 1, 3),
    (34, 'Landslide Risk Points', 8, 0.3, 0.1, true, 0, false, NULL, false, NULL, NULL, 0.1, 1, NULL, 0.15, 1, 1.5)
ON CONFLICT ("Id") DO UPDATE SET
    "Name" = EXCLUDED."Name",
    "DefaultWeight" = EXCLUDED."DefaultWeight",
    "CountWeight" = EXCLUDED."CountWeight",
    "DistanceWeight" = EXCLUDED."DistanceWeight",
    "IsNegative" = EXCLUDED."IsNegative",
    "NoPresentWeight" = EXCLUDED."NoPresentWeight",
    "UseAreaScoring" = EXCLUDED."UseAreaScoring",
    "MaxExpectedArea" = EXCLUDED."MaxExpectedArea",
    "OnlyCountWhenContainsLocation" = EXCLUDED."OnlyCountWhenContainsLocation",
    "NoteWhenContainsLocation" = EXCLUDED."NoteWhenContainsLocation",
    "NoteWhenNotContainsLocation" = EXCLUDED."NoteWhenNotContainsLocation",
    "DistanceDecayFactorKm" = EXCLUDED."DistanceDecayFactorKm",
    "CountSaturationK" = EXCLUDED."CountSaturationK",
    "TotalScoreWeight" = EXCLUDED."TotalScoreWeight",
    "NegativeImpactMaxDistanceKm" = EXCLUDED."NegativeImpactMaxDistanceKm",
    "TopNPois" = EXCLUDED."TopNPois",
    "ReferenceAccessibilityA" = EXCLUDED."ReferenceAccessibilityA";

-- Keep identity sequence past max(Id) (PostgreSQL)
SELECT setval(
    pg_get_serial_sequence('"Categories"', 'Id'),
    GREATEST((SELECT COALESCE(MAX("Id"), 1) FROM "Categories"), 1)
);

-- -----------------------------------------------------------------------------
-- 2) Adjust scores — tuned weights/decay (categories-scoring-recommendations-and-update.sql)
--    Plus new Ids 6 & 21. Id 34 (landslide) unchanged here.
-- -----------------------------------------------------------------------------

UPDATE "Categories" SET
    "DefaultWeight" = 2,
    "TotalScoreWeight" = 2,
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.2,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 1;

UPDATE "Categories" SET
    "DefaultWeight" = 7,
    "TotalScoreWeight" = 7,
    "DistanceDecayFactorKm" = 0.8,
    "NoPresentWeight" = 1.2,
    "IsNegative" = false,
    "CountWeight" = 1.5,
    "DistanceWeight" = 0.7,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 2;

UPDATE "Categories" SET
    "DefaultWeight" = 2,
    "TotalScoreWeight" = 2,
    "DistanceDecayFactorKm" = 0.8,
    "NoPresentWeight" = 0.3,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.5,
    "CountSaturationK" = 0.5,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 3;

UPDATE "Categories" SET
    "DefaultWeight" = 3,
    "TotalScoreWeight" = 3,
    "DistanceDecayFactorKm" = 2.0,
    "NoPresentWeight" = 0.3,
    "IsNegative" = false,
    "CountWeight" = 1.0,
    "DistanceWeight" = 0.8,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 4;

UPDATE "Categories" SET
    "DefaultWeight" = 5,
    "TotalScoreWeight" = 5,
    "DistanceDecayFactorKm" = 0.7,
    "NoPresentWeight" = 0.8,
    "IsNegative" = false,
    "CountWeight" = 2.0,
    "DistanceWeight" = 0.6,
    "CountSaturationK" = 0.2,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 5;

UPDATE "Categories" SET
    "DefaultWeight" = 2,
    "TotalScoreWeight" = 2,
    "DistanceDecayFactorKm" = 1.2,
    "NoPresentWeight" = 0.2,
    "IsNegative" = false,
    "CountWeight" = 0.6,
    "DistanceWeight" = 0.4,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 6;

UPDATE "Categories" SET
    "DefaultWeight" = 2,
    "TotalScoreWeight" = 2,
    "DistanceDecayFactorKm" = 1.0,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 7;

UPDATE "Categories" SET
    "DefaultWeight" = 1.5,
    "TotalScoreWeight" = 1.5,
    "DistanceDecayFactorKm" = 1.0,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 8;

UPDATE "Categories" SET
    "DefaultWeight" = 5,
    "TotalScoreWeight" = 5,
    "DistanceDecayFactorKm" = 1.2,
    "NoPresentWeight" = 1.0,
    "IsNegative" = false,
    "CountWeight" = 1.5,
    "DistanceWeight" = 0.7,
    "CountSaturationK" = 0.4,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 9;

UPDATE "Categories" SET
    "DefaultWeight" = 0.5,
    "TotalScoreWeight" = 0.5,
    "DistanceDecayFactorKm" = 1.0,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.5,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 10;

UPDATE "Categories" SET
    "DefaultWeight" = 0.5,
    "TotalScoreWeight" = 0.5,
    "DistanceDecayFactorKm" = 2.0,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.1,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 11;

UPDATE "Categories" SET
    "DefaultWeight" = 3,
    "TotalScoreWeight" = 3,
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 0.3,
    "IsNegative" = false,
    "CountWeight" = 1.0,
    "DistanceWeight" = 0.5,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 12;

UPDATE "Categories" SET
    "DefaultWeight" = 7,
    "TotalScoreWeight" = 7,
    "DistanceDecayFactorKm" = 2.0,
    "NoPresentWeight" = 1.0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 13;

UPDATE "Categories" SET
    "DefaultWeight" = 1,
    "TotalScoreWeight" = 1,
    "DistanceDecayFactorKm" = 0.8,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.7,
    "DistanceWeight" = 0.4,
    "CountSaturationK" = 0.4,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 14;

UPDATE "Categories" SET
    "DefaultWeight" = 8,
    "TotalScoreWeight" = 8,
    "DistanceDecayFactorKm" = 1.0,
    "NoPresentWeight" = 1.2,
    "IsNegative" = false,
    "CountWeight" = 1.2,
    "DistanceWeight" = 0.7,
    "CountSaturationK" = 0.4,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 15;

UPDATE "Categories" SET
    "DefaultWeight" = 5,
    "TotalScoreWeight" = 5,
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 1.0,
    "IsNegative" = false,
    "CountWeight" = 1.0,
    "DistanceWeight" = 0.6,
    "CountSaturationK" = 0.6,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 16;

UPDATE "Categories" SET
    "DefaultWeight" = 4,
    "TotalScoreWeight" = 4,
    "DistanceDecayFactorKm" = 3.0,
    "NoPresentWeight" = 0.5,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 17;

UPDATE "Categories" SET
    "DefaultWeight" = 0,
    "TotalScoreWeight" = NULL,
    "DistanceDecayFactorKm" = NULL,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0,
    "DistanceWeight" = 0,
    "CountSaturationK" = NULL,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 18;

UPDATE "Categories" SET
    "DefaultWeight" = 9,
    "TotalScoreWeight" = 9,
    "DistanceDecayFactorKm" = 0.5,
    "NoPresentWeight" = 1.25,
    "IsNegative" = false,
    "CountWeight" = 1.5,
    "DistanceWeight" = 0.9,
    "CountSaturationK" = 0.8,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 19;

UPDATE "Categories" SET
    "DefaultWeight" = 8,
    "TotalScoreWeight" = 8,
    "DistanceDecayFactorKm" = 2.0,
    "NoPresentWeight" = 0,
    "IsNegative" = true,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.6,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 20;

UPDATE "Categories" SET
    "DefaultWeight" = 2,
    "TotalScoreWeight" = 2,
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.2,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 21;

UPDATE "Categories" SET
    "DefaultWeight" = 3,
    "TotalScoreWeight" = 3,
    "DistanceDecayFactorKm" = 1.0,
    "NoPresentWeight" = 0.3,
    "IsNegative" = false,
    "CountWeight" = 1.0,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 22;

UPDATE "Categories" SET
    "DefaultWeight" = 1,
    "TotalScoreWeight" = 1,
    "DistanceDecayFactorKm" = 2.0,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.7,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 23;

UPDATE "Categories" SET
    "DefaultWeight" = 8,
    "TotalScoreWeight" = 8,
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 1.25,
    "IsNegative" = false,
    "CountWeight" = 1.5,
    "DistanceWeight" = 0.8,
    "CountSaturationK" = 0.7,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 24;

UPDATE "Categories" SET
    "DefaultWeight" = 0.5,
    "TotalScoreWeight" = 0.5,
    "DistanceDecayFactorKm" = 2.0,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.3,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.4,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 25;

UPDATE "Categories" SET
    "DefaultWeight" = 5,
    "TotalScoreWeight" = 5,
    "DistanceDecayFactorKm" = 1.2,
    "NoPresentWeight" = 1.0,
    "IsNegative" = false,
    "CountWeight" = 1.5,
    "DistanceWeight" = 0.7,
    "CountSaturationK" = 0.4,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 26;

UPDATE "Categories" SET
    "DefaultWeight" = 6,
    "TotalScoreWeight" = 6,
    "DistanceDecayFactorKm" = 0.3,
    "NoPresentWeight" = 0,
    "IsNegative" = true,
    "CountWeight" = 0.5,
    "DistanceWeight" = 1.0,
    "CountSaturationK" = 0.5,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 27;

UPDATE "Categories" SET
    "DefaultWeight" = 0,
    "TotalScoreWeight" = NULL,
    "DistanceDecayFactorKm" = NULL,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0,
    "DistanceWeight" = 0,
    "CountSaturationK" = NULL,
    "OnlyCountWhenContainsLocation" = true,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 28;

UPDATE "Categories" SET
    "DefaultWeight" = 0,
    "TotalScoreWeight" = NULL,
    "DistanceDecayFactorKm" = NULL,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0,
    "DistanceWeight" = 0,
    "CountSaturationK" = NULL,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 29;

UPDATE "Categories" SET
    "DefaultWeight" = 6,
    "TotalScoreWeight" = 6,
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 0,
    "IsNegative" = true,
    "CountWeight" = 0.5,
    "DistanceWeight" = 1.0,
    "CountSaturationK" = 0.7,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 30;

UPDATE "Categories" SET
    "DefaultWeight" = 5,
    "TotalScoreWeight" = 5,
    "DistanceDecayFactorKm" = 3.0,
    "NoPresentWeight" = 0,
    "IsNegative" = true,
    "CountWeight" = 0.3,
    "DistanceWeight" = 0.5,
    "CountSaturationK" = 0.3,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 31;

UPDATE "Categories" SET
    "DefaultWeight" = 0,
    "TotalScoreWeight" = NULL,
    "DistanceDecayFactorKm" = NULL,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0,
    "DistanceWeight" = 0,
    "CountSaturationK" = NULL,
    "OnlyCountWhenContainsLocation" = true,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 32;

UPDATE "Categories" SET
    "DefaultWeight" = 0,
    "TotalScoreWeight" = NULL,
    "DistanceDecayFactorKm" = NULL,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0,
    "DistanceWeight" = 0,
    "CountSaturationK" = NULL,
    "OnlyCountWhenContainsLocation" = true,
    "NoteWhenContainsLocation" = 'Lokacija pripada naselju'
WHERE "Id" = 33;

COMMIT;

-- -----------------------------------------------------------------------------
-- Verify
-- -----------------------------------------------------------------------------
-- SELECT "Id", "Name", "DefaultWeight", "TotalScoreWeight", "DistanceDecayFactorKm",
--        "NoPresentWeight", "IsNegative", "TopNPois", "ReferenceAccessibilityA"
-- FROM "Categories" ORDER BY "Id";
