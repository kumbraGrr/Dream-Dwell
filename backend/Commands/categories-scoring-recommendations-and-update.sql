-- =============================================================================
-- DreamDwell Categories – tuned for POST /api/Score/calculate-from-data
-- =============================================================================
-- Key parameters per category:
--   DistanceDecayFactorKm (L) : exp(-d/L) – smaller = only very nearby POIs count
--   NoPresentWeight           : absence penalty for positive categories (0 → score 5.5, ≥1.25 → score 1)
--   IsNegative                : inverts formula (more/closer POIs = lower score)
--   DefaultWeight             : fallback weight for total weighted average
--   TotalScoreWeight          : explicit weight for total weighted average (overrides DefaultWeight)
--
-- CountWeight, DistanceWeight, CountSaturationK: legacy DB columns (not read by calculate-from-data).
--
-- Formula (calculate-from-data, positive, POIs present):
--   A = sum_top5( exp(-d_i / L) )
--   quality = 1 - exp(-A / 3)
--   score   = 1 + 9 * quality                              → range [1, 10]
--
-- Formula (calculate-from-data, positive, NO POIs):
--   penalty = clamp(NoPresentWeight, 0, 1.5)
--   quality = max(0, 0.5 - 0.4 * penalty)
--   score   = 1 + 9 * quality
--   Examples: NPW=0 → 5.5 | NPW=0.5 → 3.7 | NPW=1.0 → 1.9 | NPW≥1.25 → 1.0
--
-- Formula (calculate-from-data, negative, POIs present):
--   quality = exp(-A / 3)
--   score   = 1 + 9 * quality                              → more hazards → lower
--
-- Formula (calculate-from-data, negative, NO POIs):
--   score = 10  (no hazards = best)
--
-- Total score = weighted_avg(score_i, w_i)
--   where w_i = max(0.1, |TotalScoreWeight ?? DefaultWeight|)
-- =============================================================================

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 1 – Cultural and Historical Sites
-- Nice-to-have; people walk 1-2 km. Low total weight.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 2,
  "TotalScoreWeight"       = 2,
  "DistanceDecayFactorKm"  = 1.5,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.2,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 1;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 2 – Shops and Commercial Buildings
-- Essential daily amenity. Walk ≤800 m. High total weight.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 7,
  "TotalScoreWeight"       = 7,
  "DistanceDecayFactorKm"  = 0.8,
  "NoPresentWeight"        = 1.2,
  "IsNegative"             = false,
  "CountWeight"            = 1.5,
  "DistanceWeight"         = 0.7,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 2;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 3 – ATMs and Banks
-- Occasionally needed. Walk ≤1 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 2,
  "TotalScoreWeight"       = 2,
  "DistanceDecayFactorKm"  = 0.8,
  "NoPresentWeight"        = 0.3,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.5,
  "CountSaturationK"       = 0.5,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 3;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 4 – Public Services
-- Government offices – infrequently needed. Broader radius.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 3,
  "TotalScoreWeight"       = 3,
  "DistanceDecayFactorKm"  = 2.0,
  "NoPresentWeight"        = 0.3,
  "IsNegative"             = false,
  "CountWeight"            = 1.0,
  "DistanceWeight"         = 0.8,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 4;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 5 – Restaurants and Cafes
-- Important for daily quality of life. Walk ≤700 m.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 5,
  "TotalScoreWeight"       = 5,
  "DistanceDecayFactorKm"  = 0.7,
  "NoPresentWeight"        = 0.8,
  "IsNegative"             = false,
  "CountWeight"            = 2.0,
  "DistanceWeight"         = 0.6,
  "CountSaturationK"       = 0.2,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 5;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 6 – Community & Social Services (insert_categories_from_csv_with_adjusted_scores.sql)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 2,
  "TotalScoreWeight"       = 2,
  "DistanceDecayFactorKm"  = 1.2,
  "NoPresentWeight"        = 0.2,
  "IsNegative"             = false,
  "CountWeight"            = 0.6,
  "DistanceWeight"         = 0.4,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 6;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 7 – Nightlife & Entertainment
-- Nice-to-have; broader walk radius.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 2,
  "TotalScoreWeight"       = 2,
  "DistanceDecayFactorKm"  = 1.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 7;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 8 – Recycling Services
-- Convenience. Walk ≤1 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 1.5,
  "TotalScoreWeight"       = 1.5,
  "DistanceDecayFactorKm"  = 1.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 8;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 9 – Recreational Facilities
-- Pools, gyms, sports centres. Walk/drive ≤1.2 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 5,
  "TotalScoreWeight"       = 5,
  "DistanceDecayFactorKm"  = 1.2,
  "NoPresentWeight"        = 1.0,
  "IsNegative"             = false,
  "CountWeight"            = 1.5,
  "DistanceWeight"         = 0.7,
  "CountSaturationK"       = 0.4,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 9;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 10 – Laundry Services
-- Very low importance.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0.5,
  "TotalScoreWeight"       = 0.5,
  "DistanceDecayFactorKm"  = 1.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.5,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 10;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 11 – Accommodation
-- Hotels near home – mostly irrelevant for residential.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0.5,
  "TotalScoreWeight"       = 0.5,
  "DistanceDecayFactorKm"  = 2.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.1,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 11;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 12 – Arts & Culture
-- Theatres, museums. Walk ≤1.5 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 3,
  "TotalScoreWeight"       = 3,
  "DistanceDecayFactorKm"  = 1.5,
  "NoPresentWeight"        = 0.3,
  "IsNegative"             = false,
  "CountWeight"            = 1.0,
  "DistanceWeight"         = 0.5,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 12;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 13 – Health & Medical
-- Hospitals, clinics – critical. Broader radius (people drive).
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 7,
  "TotalScoreWeight"       = 7,
  "DistanceDecayFactorKm"  = 2.0,
  "NoPresentWeight"        = 1.0,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 13;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 14 – Personal Services
-- Barbers, beauty salons. Nice-to-have. Walk ≤800 m.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 1,
  "TotalScoreWeight"       = 1,
  "DistanceDecayFactorKm"  = 0.8,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.7,
  "DistanceWeight"         = 0.4,
  "CountSaturationK"       = 0.4,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 14;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 15 – Outdoors & Parks
-- Essential for quality of life. Walk ≤1 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 8,
  "TotalScoreWeight"       = 8,
  "DistanceDecayFactorKm"  = 1.0,
  "NoPresentWeight"        = 1.2,
  "IsNegative"             = false,
  "CountWeight"            = 1.2,
  "DistanceWeight"         = 0.7,
  "CountSaturationK"       = 0.4,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 15;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 16 – Medical Services
-- Pharmacies, specialist clinics. Walk/drive ≤1.5 km.
-- Lower weight than Health & Medical (13) to avoid double-counting.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 5,
  "TotalScoreWeight"       = 5,
  "DistanceDecayFactorKm"  = 1.5,
  "NoPresentWeight"        = 1.0,
  "IsNegative"             = false,
  "CountWeight"            = 1.0,
  "DistanceWeight"         = 0.6,
  "CountSaturationK"       = 0.6,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 16;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 17 – Emergency Services
-- Fire, police. Response time matters more than walking distance.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 4,
  "TotalScoreWeight"       = 4,
  "DistanceDecayFactorKm"  = 3.0,
  "NoPresentWeight"        = 0.5,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 17;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 18 – Parking, Gas stations & Charging
-- User disabled (all zeros). Give minimal weight so it still shows but
-- barely affects total. Set TotalScoreWeight = NULL → uses DefaultWeight.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0,
  "TotalScoreWeight"       = NULL,
  "DistanceDecayFactorKm"  = NULL,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0,
  "DistanceWeight"         = 0,
  "CountSaturationK"       = NULL,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 18;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 19 – Public Transportation  ★ TOP PRIORITY
-- Bus/tram stop must be within 200-500 m. Aggressive decay.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 9,
  "TotalScoreWeight"       = 9,
  "DistanceDecayFactorKm"  = 0.5,
  "NoPresentWeight"        = 1.25,
  "IsNegative"             = false,
  "CountWeight"            = 1.5,
  "DistanceWeight"         = 0.9,
  "CountSaturationK"       = 0.8,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 19;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 20 – Natural Hazards  ★ NEGATIVE
-- Floods, landslides. Broad impact zone. High total weight.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 8,
  "TotalScoreWeight"       = 8,
  "DistanceDecayFactorKm"  = 2.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = true,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.6,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 20;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 21 – Tourism & Visitor Services (insert_categories_from_csv_with_adjusted_scores.sql)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 2,
  "TotalScoreWeight"       = 2,
  "DistanceDecayFactorKm"  = 1.5,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.2,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 21;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 22 – Markets and Commercial Spaces
-- Overlaps with Shops (2). Lowered to avoid double-counting retail.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 3,
  "TotalScoreWeight"       = 3,
  "DistanceDecayFactorKm"  = 1.0,
  "NoPresentWeight"        = 0.3,
  "IsNegative"             = false,
  "CountWeight"            = 1.0,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 22;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 23 – Religious and Cultural Sites
-- Very low scoring relevance.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 1,
  "TotalScoreWeight"       = 1,
  "DistanceDecayFactorKm"  = 2.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.7,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 23;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 24 – Educational Institutions  ★ TOP PRIORITY
-- Schools, kindergartens – critical for families. Walk ≤1.5 km.
-- Maximum absence penalty (score=1 when no schools nearby).
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 8,
  "TotalScoreWeight"       = 8,
  "DistanceDecayFactorKm"  = 1.5,
  "NoPresentWeight"        = 1.25,
  "IsNegative"             = false,
  "CountWeight"            = 1.5,
  "DistanceWeight"         = 0.8,
  "CountSaturationK"       = 0.7,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 24;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 25 – Gas stations
-- Low importance; people drive to them.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0.5,
  "TotalScoreWeight"       = 0.5,
  "DistanceDecayFactorKm"  = 2.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0.3,
  "DistanceWeight"         = 0.3,
  "CountSaturationK"       = 0.4,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 25;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 26 – Sports & Recreation
-- Gyms, pitches. Walk/drive ≤1.2 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 5,
  "TotalScoreWeight"       = 5,
  "DistanceDecayFactorKm"  = 1.2,
  "NoPresentWeight"        = 1.0,
  "IsNegative"             = false,
  "CountWeight"            = 1.5,
  "DistanceWeight"         = 0.7,
  "CountSaturationK"       = 0.4,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 26;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 27 – Traffic noise  ★ NEGATIVE
-- Very local effect: noise drops fast. Only sources ≤300 m matter much.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 6,
  "TotalScoreWeight"       = 6,
  "DistanceDecayFactorKm"  = 0.3,
  "NoPresentWeight"        = 0,
  "IsNegative"             = true,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 1.0,
  "CountSaturationK"       = 0.5,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 27;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 28 – Planning & Environmental Restrictions  (polygon-only)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0,
  "TotalScoreWeight"       = NULL,
  "DistanceDecayFactorKm"  = NULL,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0,
  "DistanceWeight"         = 0,
  "CountSaturationK"       = NULL,
  "OnlyCountWhenContainsLocation" = true,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 28;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 29 – Plan  (unused placeholder)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0,
  "TotalScoreWeight"       = NULL,
  "DistanceDecayFactorKm"  = NULL,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0,
  "DistanceWeight"         = 0,
  "CountSaturationK"       = NULL,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 29;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 30 – Waste Management Facilities  ★ NEGATIVE
-- Landfills, incinerators. Moderate impact zone.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 6,
  "TotalScoreWeight"       = 6,
  "DistanceDecayFactorKm"  = 1.5,
  "NoPresentWeight"        = 0,
  "IsNegative"             = true,
  "CountWeight"            = 0.5,
  "DistanceWeight"         = 1.0,
  "CountSaturationK"       = 0.7,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 30;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 31 – Prisons  ★ NEGATIVE
-- Broad perception zone. People avoid living within ~3 km.
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 5,
  "TotalScoreWeight"       = 5,
  "DistanceDecayFactorKm"  = 3.0,
  "NoPresentWeight"        = 0,
  "IsNegative"             = true,
  "CountWeight"            = 0.3,
  "DistanceWeight"         = 0.5,
  "CountSaturationK"       = 0.3,
  "OnlyCountWhenContainsLocation" = false,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 31;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 32 – National parks or Forest parks  (polygon-only)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0,
  "TotalScoreWeight"       = NULL,
  "DistanceDecayFactorKm"  = NULL,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0,
  "DistanceWeight"         = 0,
  "CountSaturationK"       = NULL,
  "OnlyCountWhenContainsLocation" = true,
  "NoteWhenContainsLocation" = NULL
WHERE "Id" = 32;

-- ─────────────────────────────────────────────────────────────────────────────
-- Id 33 – Administrative  (polygon-only)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE "Categories" SET
  "DefaultWeight"          = 0,
  "TotalScoreWeight"       = NULL,
  "DistanceDecayFactorKm"  = NULL,
  "NoPresentWeight"        = 0,
  "IsNegative"             = false,
  "CountWeight"            = 0,
  "DistanceWeight"         = 0,
  "CountSaturationK"       = NULL,
  "OnlyCountWhenContainsLocation" = true,
  "NoteWhenContainsLocation" = 'Lokacija pripada naselju'
WHERE "Id" = 33;

COMMIT;

-- ─────────────────────────────────────────────────────────────────────────────
-- Verify
-- ─────────────────────────────────────────────────────────────────────────────
SELECT "Id", "Name",
       "DefaultWeight", "TotalScoreWeight",
       "DistanceDecayFactorKm", "NoPresentWeight", "IsNegative",
       "CountWeight", "DistanceWeight", "CountSaturationK",
       "OnlyCountWhenContainsLocation", "NoteWhenContainsLocation"
FROM "Categories"
ORDER BY "Id";
