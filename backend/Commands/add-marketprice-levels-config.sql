-- Configurable fallback chain for the report's market price.
--
-- WHY
-- ───
-- The chain (settlement → district/općina → whole dataset) and its "at least N
-- listings" threshold were hard-coded in JavaScript. Both are policy, not
-- logic, and they differ per city: a dataset with dense street-level geocoding
-- can demand 20 listings at settlement level, a thin one may need to skip that
-- level entirely. Per the project's governing rule, behaviour that varies by
-- city belongs in configuration.
--
-- WHAT IS DELIBERATELY *NOT* HERE
-- ───────────────────────────────
-- "Općina" and "gradska četvrt" are NOT two levels. Both live in the same
-- Admin_opcine table and are distinguished only by which name column is
-- populated:
--     jmsIme  filled → Zagreb city district ("Podsused - Vrapče")
--     zaLabele filled → municipality ("Općina Bistra")
-- For any given address exactly ONE of them contains it, so chaining district
-- → općina would not be a fallback: when the district has no data, there is no
-- općina covering that same address to fall back to. They are one level.
--
-- Idempotent: safe to run more than once.

BEGIN;

SET LOCAL search_path TO public;

CREATE TABLE IF NOT EXISTS public."MarketPriceLevels" (
    "Id"          serial       PRIMARY KEY,
    -- Which aggregation endpoint this level uses. The backend maps these keys;
    -- adding a new key requires code, changing order/threshold/label does not.
    "LevelKey"    varchar(32)  NOT NULL,
    -- Ascending: 1 is tried first.
    "SortOrder"   integer      NOT NULL,
    -- Shown to the reader so a figure is never mistaken for a narrower area
    -- than it describes.
    "DisplayLabel" text        NOT NULL,
    -- Below this many listings the level is skipped and the chain moves on.
    -- A median over three listings is noise.
    "MinListings" integer      NOT NULL DEFAULT 5,
    -- Which geocode precisions may be counted AT THIS LEVEL.
    --
    -- Precision describes the FINEST area a listing can honestly be attributed
    -- to, not a blanket "good/bad" verdict:
    --   'district' means the scraper recognised the district from the listing
    --   text and used its centroid — the listing really is in that district, we
    --   just do not know where inside it. Perfectly valid for a DISTRICT median,
    --   invalid for a settlement one.
    --   'city' means geocoding failed outright and the coordinate is the city
    --   centre; that listing could be anywhere, so it counts only city-wide.
    --
    -- Treating district and city as equally untrustworthy (the first version of
    -- this) threw away thousands of legitimately-placed listings.
    "AllowedPrecisions" text[]  NOT NULL DEFAULT ARRAY['exact','street'],
    "IsEnabled"   boolean      NOT NULL DEFAULT true,
    -- Free-text note for whoever edits this later.
    "Notes"       text         NULL
);

ALTER TABLE public."MarketPriceLevels"
  DROP CONSTRAINT IF EXISTS "CK_MarketPriceLevels_LevelKey";
ALTER TABLE public."MarketPriceLevels"
  ADD CONSTRAINT "CK_MarketPriceLevels_LevelKey"
  CHECK ("LevelKey" IN ('settlement', 'district', 'overall'));

CREATE UNIQUE INDEX IF NOT EXISTS ux_marketpricelevels_key
  ON public."MarketPriceLevels" ("LevelKey");

-- Seed the current behaviour so nothing changes on first deploy.
INSERT INTO public."MarketPriceLevels"
    ("LevelKey", "SortOrder", "DisplayLabel", "MinListings", "AllowedPrecisions", "IsEnabled", "Notes")
VALUES
    ('settlement', 1, 'naselje', 5,
     ARRAY['exact','street'], true,
     'Settlements layer. Only genuine addresses: a district centroid says nothing about which settlement inside it.'),
    ('district',   2, 'gradska četvrt / općina', 5,
     ARRAY['exact','street','district','unknown'], true,
     'Admin_opcine layer — Zagreb city districts AND surrounding municipalities; exactly one contains any address. '
     'Accepts district centroids: the scraper did identify the district, only not the spot inside it. '
     'Also accepts unknown (legacy rows with a unique, non-centre coordinate — most of those geocoded fine, we simply did not record how).'),
    ('overall',    3, 'šire područje', 5,
     ARRAY['exact','street','district','city','unknown'], true,
     'Whole dataset, no spatial join. Even a failed geocode is honest at city scale, so everything counts here.')
ON CONFLICT ("LevelKey") DO NOTHING;

-- Self-check: refuse to commit a chain the application cannot use.
DO $verify$
DECLARE
  enabled_count integer;
BEGIN
  SELECT COUNT(*) INTO enabled_count
    FROM public."MarketPriceLevels" WHERE "IsEnabled";

  IF enabled_count = 0 THEN
    RAISE EXCEPTION 'No enabled market price levels — the report would never show a price.';
  END IF;

  IF EXISTS (SELECT "SortOrder" FROM public."MarketPriceLevels" WHERE "IsEnabled"
              GROUP BY "SortOrder" HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate SortOrder among enabled levels — chain order is ambiguous.';
  END IF;

  IF EXISTS (
      SELECT 1 FROM public."MarketPriceLevels", unnest("AllowedPrecisions") AS p
       WHERE p NOT IN ('exact','street','district','city','unknown')) THEN
    RAISE EXCEPTION 'AllowedPrecisions contains a value outside exact/street/district/city/unknown.';
  END IF;

  IF EXISTS (SELECT 1 FROM public."MarketPriceLevels"
              WHERE "IsEnabled" AND cardinality("AllowedPrecisions") = 0) THEN
    RAISE EXCEPTION 'An enabled level accepts no precisions — it can never return data.';
  END IF;

  RAISE NOTICE 'OK — % market price level(s) enabled in database "%": %',
    enabled_count,
    current_database(),
    (SELECT string_agg("SortOrder" || '. ' || "LevelKey" || ' (min ' || "MinListings" || ')', '  →  '
                       ORDER BY "SortOrder")
       FROM public."MarketPriceLevels" WHERE "IsEnabled");
END
$verify$;

COMMIT;

-- ─────────────────────────────────────────────────────────────────────────────
-- How to change the chain afterwards — no deploy needed
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Skip the settlement level entirely (useful while geocoding is still poor):
--   UPDATE public."MarketPriceLevels" SET "IsEnabled" = false WHERE "LevelKey" = 'settlement';
--
-- Demand a bigger sample before quoting a district figure:
--   UPDATE public."MarketPriceLevels" SET "MinListings" = 20 WHERE "LevelKey" = 'district';
--
-- Never fall back to the city-wide figure (report shows "no data" instead):
--   UPDATE public."MarketPriceLevels" SET "IsEnabled" = false WHERE "LevelKey" = 'overall';
--
-- Inspect the active chain:
--   SELECT "SortOrder", "LevelKey", "DisplayLabel", "MinListings", "IsEnabled"
--     FROM public."MarketPriceLevels" ORDER BY "SortOrder";
