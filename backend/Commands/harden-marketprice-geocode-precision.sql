-- Second line of defence for GeocodePrecision.
--
-- Run AFTER add-marketprice-spatial-and-provenance.sql.
--
-- WHY
-- ───
-- The backend excludes unreliable coordinates from per-area statistics via
--   ("GeocodePrecision" IN ('exact','street'))
-- but that check lives in application code. If any future writer — a manual
-- INSERT, a SQL import, a new scraper — omits the column, the row would land
-- as NULL. Making NULL impossible means the worst case is a row that is
-- *excluded* from area statistics, never one that is silently trusted.
--
-- Failing closed is the point: an under-counted district is a visible problem,
-- a wrongly-counted one is not.

BEGIN;

-- Pin the schema. Without this the script depends on the caller's
-- search_path — run it from a pgAdmin session with a different path and the
-- ALTERs silently target a different table, the script reports success, and the
-- application still sees no columns.
SET LOCAL search_path TO public;

-- Any rows still NULL (inserted between the two scripts) become 'unknown'.
UPDATE public."MarketPrices"
   SET "GeocodePrecision" = 'unknown'
 WHERE "GeocodePrecision" IS NULL;

ALTER TABLE public."MarketPrices"
  ALTER COLUMN "GeocodePrecision" SET DEFAULT 'unknown';

ALTER TABLE public."MarketPrices"
  ALTER COLUMN "GeocodePrecision" SET NOT NULL;

-- Tighten the check now that NULL is gone.
ALTER TABLE public."MarketPrices"
  DROP CONSTRAINT IF EXISTS "CK_MarketPrices_GeocodePrecision";
ALTER TABLE public."MarketPrices"
  ADD CONSTRAINT "CK_MarketPrices_GeocodePrecision"
  CHECK ("GeocodePrecision" IN ('exact', 'street', 'district', 'city', 'unknown'));

COMMIT;

-- ─────────────────────────────────────────────────────────────────────────────
-- Where the data stands after this
-- ─────────────────────────────────────────────────────────────────────────────
--
--   SELECT "GeocodePrecision", COUNT(*) FROM public."MarketPrices" GROUP BY 1 ORDER BY 2 DESC;
--
-- Expect every existing row to be unknown / city / district: their addresses
-- were never stored and are not recoverable. They now feed the city-wide
-- figure only (stats-overall), which is the level they are honest at.
--
-- Per-area aggregates will therefore be EMPTY until the first scrape lands with
-- the fixed geocoder. That is intended: an empty district beats a district
-- whose median was built from listings that are not in it.
--
-- To watch it recover:
--   SELECT "GeocodePrecision", COUNT(*) FROM public."MarketPrices"
--    WHERE "CreatedAt" > NOW() - INTERVAL '1 day' GROUP BY 1;
