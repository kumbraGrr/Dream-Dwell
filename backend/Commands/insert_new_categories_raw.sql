-- New Categories: Id 6, 21, 34 — plain INSERT (PostgreSQL)
-- Re-run safe: ON CONFLICT DO UPDATE

BEGIN;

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
    (
        6,
        'Community & Social Services',
        2,
        0.6,
        0.4,
        false,
        0.2,
        false,
        NULL,
        false,
        NULL,
        NULL,
        1.2,
        0.3,
        2,
        NULL,
        5,
        4
    ),
    (
        21,
        'Tourism & Visitor Services',
        2,
        0.5,
        0.3,
        false,
        0,
        false,
        NULL,
        false,
        NULL,
        NULL,
        1.5,
        0.3,
        2,
        NULL,
        5,
        5
    ),
    (
        34,
        'Landslide Risk Points',
        8,
        0.3,
        0.1,
        true,
        0,
        false,
        NULL,
        false,
        NULL,
        NULL,
        0.1,
        1,
        NULL,
        0.15,
        1,
        1.5
    )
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
    "DistanceDecayFactorKm" = 1.5,
    "NoPresentWeight" = 0,
    "IsNegative" = false,
    "CountWeight" = 0.5,
    "DistanceWeight" = 0.3,
    "CountSaturationK" = 0.2,
    "OnlyCountWhenContainsLocation" = false,
    "NoteWhenContainsLocation" = NULL
WHERE "Id" = 21;

SELECT setval(
    pg_get_serial_sequence('"Categories"', 'Id'),
    GREATEST((SELECT COALESCE(MAX("Id"), 1) FROM "Categories"), 1)
);

COMMIT;
