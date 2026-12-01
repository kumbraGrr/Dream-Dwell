-- =============================================================================
-- Insert / upsert "new" Categories from JSON (same data as categories_new.json)
-- =============================================================================
-- New Ids: 6 (Community & Social), 21 (Tourism & Visitor), 34 (Landslide Risk).
-- PostgreSQL: uses json_to_recordset on embedded JSON (keep in sync with the .json file).
-- Safe to re-run: ON CONFLICT ("Id") DO UPDATE.
-- =============================================================================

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
)
SELECT
    t."Id",
    t."Name",
    t."DefaultWeight",
    t."CountWeight",
    t."DistanceWeight",
    t."IsNegative",
    t."NoPresentWeight",
    t."UseAreaScoring",
    t."MaxExpectedArea",
    t."OnlyCountWhenContainsLocation",
    t."NoteWhenContainsLocation",
    t."NoteWhenNotContainsLocation",
    t."DistanceDecayFactorKm",
    t."CountSaturationK",
    t."TotalScoreWeight",
    t."NegativeImpactMaxDistanceKm",
    t."TopNPois",
    t."ReferenceAccessibilityA"
FROM json_to_recordset($json$
[
  {
    "Id": 6,
    "Name": "Community & Social Services",
    "DefaultWeight": 2,
    "CountWeight": 0.6,
    "DistanceWeight": 0.4,
    "IsNegative": false,
    "NoPresentWeight": 0.2,
    "UseAreaScoring": false,
    "MaxExpectedArea": null,
    "OnlyCountWhenContainsLocation": false,
    "NoteWhenContainsLocation": null,
    "NoteWhenNotContainsLocation": null,
    "DistanceDecayFactorKm": 1.2,
    "CountSaturationK": 0.3,
    "TotalScoreWeight": 2,
    "NegativeImpactMaxDistanceKm": null,
    "TopNPois": 5,
    "ReferenceAccessibilityA": 4
  },
  {
    "Id": 21,
    "Name": "Tourism & Visitor Services",
    "DefaultWeight": 2,
    "CountWeight": 0.5,
    "DistanceWeight": 0.3,
    "IsNegative": false,
    "NoPresentWeight": 0,
    "UseAreaScoring": false,
    "MaxExpectedArea": null,
    "OnlyCountWhenContainsLocation": false,
    "NoteWhenContainsLocation": null,
    "NoteWhenNotContainsLocation": null,
    "DistanceDecayFactorKm": 1.5,
    "CountSaturationK": 0.3,
    "TotalScoreWeight": 2,
    "NegativeImpactMaxDistanceKm": null,
    "TopNPois": 5,
    "ReferenceAccessibilityA": 5
  },
  {
    "Id": 34,
    "Name": "Landslide Risk Points",
    "DefaultWeight": 8,
    "CountWeight": 0.3,
    "DistanceWeight": 0.1,
    "IsNegative": true,
    "NoPresentWeight": 0,
    "UseAreaScoring": false,
    "MaxExpectedArea": null,
    "OnlyCountWhenContainsLocation": false,
    "NoteWhenContainsLocation": null,
    "NoteWhenNotContainsLocation": null,
    "DistanceDecayFactorKm": 0.1,
    "CountSaturationK": 1,
    "TotalScoreWeight": null,
    "NegativeImpactMaxDistanceKm": 0.15,
    "TopNPois": 1,
    "ReferenceAccessibilityA": 1.5
  }
]
$json$::json) AS t(
    "Id" integer,
    "Name" text,
    "DefaultWeight" double precision,
    "CountWeight" double precision,
    "DistanceWeight" double precision,
    "IsNegative" boolean,
    "NoPresentWeight" double precision,
    "UseAreaScoring" boolean,
    "MaxExpectedArea" double precision,
    "OnlyCountWhenContainsLocation" boolean,
    "NoteWhenContainsLocation" text,
    "NoteWhenNotContainsLocation" text,
    "DistanceDecayFactorKm" double precision,
    "CountSaturationK" double precision,
    "TotalScoreWeight" double precision,
    "NegativeImpactMaxDistanceKm" double precision,
    "TopNPois" integer,
    "ReferenceAccessibilityA" double precision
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

-- Tuned scores for 6 & 21 (same as categories-scoring-recommendations / full import script)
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
