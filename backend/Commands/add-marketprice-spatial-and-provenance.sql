-- MarketPrices: spatial index + denormalised area membership + geocode provenance.
--
-- WHY
-- ───
-- 1. SPEED. The settlement aggregation had no usable index on either side:
--    the listing point was built per row with
--      ST_Transform(ST_SetSRID(ST_MakePoint("Longitude","Latitude"),4326),3765)
--    (no geometry column existed — the only index was a btree over two doubles),
--    and the settlement geometry was wrapped in a CASE expression, which makes
--    any GiST index on it unusable. Result: a nested loop of roughly
--    4 000 listings × 6 700 settlements ≈ 27 million point-in-polygon tests on
--    EVERY request, for a value that never changes for a given listing.
--    Hence the 120 s command timeout the backend grants itself.
--
-- 2. CORRECTNESS. 59.6 % of all listings (2 408 of 4 040) currently land in
--    "Gornji grad - Medveščak". That is not the market; it is the scraper's
--    geocoding falling back to a district centroid or to the Zagreb city centre
--    (45.815, 15.982), which lies inside that district. Those rows must be
--    identifiable and excluded from aggregates, otherwise every district median
--    is wrong — the fallback district is polluted and all others are starved.
--
--    price_scraper.py already extracts `location_text` for every listing and
--    uses it for geocoding, but the INSERT drops it. Persisting it is what
--    makes a later, better re-geocode possible at all.
--
-- Idempotent: safe to run more than once.

BEGIN;

-- Pin the schema. Without this the script depends on the caller's
-- search_path — run it from a pgAdmin session with a different path and the
-- ALTERs silently target a different table, the script reports success, and the
-- application still sees no columns.
SET LOCAL search_path TO public;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Provenance columns
-- ─────────────────────────────────────────────────────────────────────────────

-- The raw location string from the listing ("Špansko, Stenjevec"), previously
-- discarded. Keeping it means a bad coordinate can be re-derived later without
-- re-scraping the portal.
ALTER TABLE public."MarketPrices"
  ADD COLUMN IF NOT EXISTS "LocationText" text NULL;

-- How trustworthy the coordinate is. Only 'exact' and 'street' belong in
-- per-area statistics; the rest are area centroids standing in for an unknown
-- address and would silently distort any median.
--   exact    — coordinates published by the listing itself
--   street   — geocoded from a street + house number
--   district — geocoded to a neighbourhood/district centroid (_DISTRICT_COORDS)
--   city     — fell back to the city centre; location effectively unknown
--   unknown  — provenance not recorded (legacy rows)
ALTER TABLE public."MarketPrices"
  ADD COLUMN IF NOT EXISTS "GeocodePrecision" varchar(16) NULL;

ALTER TABLE public."MarketPrices"
  DROP CONSTRAINT IF EXISTS "CK_MarketPrices_GeocodePrecision";
ALTER TABLE public."MarketPrices"
  ADD CONSTRAINT "CK_MarketPrices_GeocodePrecision"
  CHECK ("GeocodePrecision" IS NULL OR "GeocodePrecision" IN
         ('exact', 'street', 'district', 'city', 'unknown'));

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Geometry + spatial index
-- ─────────────────────────────────────────────────────────────────────────────

-- Stored in 4326 on purpose: ST_MakePoint and ST_SetSRID are IMMUTABLE, so a
-- GENERATED ... STORED column is accepted on every PostGIS version. ST_Transform
-- is declared immutable but actually depends on spatial_ref_sys, so we do not
-- rely on it here. Containment (ST_Within) is topologically correct in 4326 —
-- only distances and areas would need a projected CRS.
ALTER TABLE public."MarketPrices"
  ADD COLUMN IF NOT EXISTS geom_4326 geometry(Point, 4326)
  GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint("Longitude", "Latitude"), 4326)
  ) STORED;

CREATE INDEX IF NOT EXISTS ix_marketprices_geom_4326
  ON public."MarketPrices" USING GIST (geom_4326);

-- Reference layers normalised to the same SRID ONCE, so the query no longer
-- needs the CASE wrapper that disabled their indexes.
ALTER TABLE public."Settlements"
  ADD COLUMN IF NOT EXISTS geom_4326 geometry(Geometry, 4326);
UPDATE public."Settlements"
   SET geom_4326 = ST_Transform(
         ST_SetSRID(geom, COALESCE(NULLIF(ST_SRID(geom), 0), 3765)), 4326)
 WHERE geom IS NOT NULL AND geom_4326 IS NULL;
CREATE INDEX IF NOT EXISTS ix_settlements_geom_4326
  ON public."Settlements" USING GIST (geom_4326);

ALTER TABLE public."Admin_opcine"
  ADD COLUMN IF NOT EXISTS geom_4326 geometry(Geometry, 4326);
UPDATE public."Admin_opcine"
   SET geom_4326 = ST_Transform(
         ST_SetSRID(geom, COALESCE(NULLIF(ST_SRID(geom), 0), 3765)), 4326)
 WHERE geom IS NOT NULL AND geom_4326 IS NULL;
CREATE INDEX IF NOT EXISTS ix_adminopcine_geom_4326
  ON public."Admin_opcine" USING GIST (geom_4326);

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Denormalised area membership
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public."MarketPrices"
  ADD COLUMN IF NOT EXISTS "SettlementId" bigint  NULL,
  ADD COLUMN IF NOT EXISTS "OpcinaId"     integer NULL;

CREATE INDEX IF NOT EXISTS ix_marketprices_settlement ON public."MarketPrices" ("SettlementId");
CREATE INDEX IF NOT EXISTS ix_marketprices_opcina     ON public."MarketPrices" ("OpcinaId");
-- Composite: aggregations always filter by PropertyType and group by area.
CREATE INDEX IF NOT EXISTS ix_marketprices_type_opcina
  ON public."MarketPrices" ("PropertyType", "OpcinaId");

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Backfill — AFTER the indexes exist, otherwise it is the same nested loop
-- ─────────────────────────────────────────────────────────────────────────────

UPDATE public."MarketPrices" mp
   SET "SettlementId" = s."id"
  FROM public."Settlements" s
 WHERE mp.geom_4326 IS NOT NULL
   AND ST_Within(mp.geom_4326, s.geom_4326);

UPDATE public."MarketPrices" mp
   SET "OpcinaId" = o."id"
  FROM public."Admin_opcine" o
 WHERE mp.geom_4326 IS NOT NULL
   AND ST_Within(mp.geom_4326, o.geom_4326);

-- Provenance backfill. We cannot recover the real precision for existing rows,
-- but a centroid fallback has an unmistakable signature: many listings sharing
-- one exact coordinate. Real addresses practically never collide to 6 decimals.
WITH dup AS (
  SELECT "Latitude", "Longitude"
    FROM public."MarketPrices"
   GROUP BY 1, 2
  HAVING COUNT(*) >= 20
)
UPDATE public."MarketPrices" mp
   SET "GeocodePrecision" = 'district'
  FROM dup
 WHERE mp."GeocodePrecision" IS NULL
   AND mp."Latitude"  = dup."Latitude"
   AND mp."Longitude" = dup."Longitude";

-- The city-centre fallback specifically (price_scraper.ZAGREB_CENTER).
UPDATE public."MarketPrices"
   SET "GeocodePrecision" = 'city'
 WHERE ROUND("Latitude"::numeric,  3) = 45.815
   AND ROUND("Longitude"::numeric, 3) = 15.982;

UPDATE public."MarketPrices"
   SET "GeocodePrecision" = 'unknown'
 WHERE "GeocodePrecision" IS NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Trigger — keeps membership current for every future write
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Deliberately in the database rather than in the scraper: it also covers manual
-- inserts, the Manager UI and bulk SQL imports, and the scraper needs to know
-- nothing about administrative polygons. If boundaries ever change, re-running
-- the two UPDATEs above is the whole fix.

CREATE OR REPLACE FUNCTION assign_marketprice_areas() RETURNS trigger AS $$
DECLARE
  pt geometry(Point, 4326);
BEGIN
  pt := ST_SetSRID(ST_MakePoint(NEW."Longitude", NEW."Latitude"), 4326);

  SELECT s."id" INTO NEW."SettlementId"
    FROM public."Settlements" s
   WHERE ST_Within(pt, s.geom_4326)
   LIMIT 1;

  SELECT o."id" INTO NEW."OpcinaId"
    FROM public."Admin_opcine" o
   WHERE ST_Within(pt, o.geom_4326)
   LIMIT 1;

  IF NEW."GeocodePrecision" IS NULL THEN
    NEW."GeocodePrecision" := 'unknown';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_marketprice_areas ON public."MarketPrices";
CREATE TRIGGER trg_marketprice_areas
  BEFORE INSERT OR UPDATE OF "Latitude", "Longitude"
  ON public."MarketPrices"
  FOR EACH ROW EXECUTE FUNCTION assign_marketprice_areas();

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Self-check — fail loudly instead of reporting a hollow success
-- ─────────────────────────────────────────────────────────────────────────────
--
-- This script once ran to "COMMIT ... successfully" against the wrong database
-- while the application kept throwing
--   42703: column mp.GeocodePrecision does not exist
-- The only output was two DROP ... IF EXISTS notices, which appear on an empty
-- database too — so nothing in the result actually proved the work had happened.
--
-- Now the transaction refuses to commit unless every object exists, and it
-- prints the database it touched so a mismatch is obvious at a glance.
DO $verify$
DECLARE
  missing text := '';
BEGIN
  IF to_regclass('public."MarketPrices"') IS NULL THEN
    RAISE EXCEPTION 'Table public."MarketPrices" not found in database %', current_database();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema='public' AND table_name='MarketPrices'
                    AND column_name='GeocodePrecision') THEN missing := missing || ' GeocodePrecision'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema='public' AND table_name='MarketPrices'
                    AND column_name='LocationText') THEN missing := missing || ' LocationText'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema='public' AND table_name='MarketPrices'
                    AND column_name='SettlementId') THEN missing := missing || ' SettlementId'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema='public' AND table_name='MarketPrices'
                    AND column_name='OpcinaId') THEN missing := missing || ' OpcinaId'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema='public' AND table_name='MarketPrices'
                    AND column_name='geom_4326') THEN missing := missing || ' geom_4326'; END IF;

  IF missing <> '' THEN
    RAISE EXCEPTION 'Missing columns after migration:%  (database=%, schema=public)',
      missing, current_database();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_marketprice_areas') THEN
    RAISE EXCEPTION 'Trigger trg_marketprice_areas missing (database=%)', current_database();
  END IF;

  RAISE NOTICE 'OK — migration applied to database "%" (schema public). Rows: %, of which assigned to an općina: %',
    current_database(),
    (SELECT COUNT(*) FROM public."MarketPrices"),
    (SELECT COUNT(*) FROM public."MarketPrices" WHERE "OpcinaId" IS NOT NULL);
END
$verify$;

COMMIT;

-- ─────────────────────────────────────────────────────────────────────────────
-- Verification — run these after applying
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Distribution of geocode quality:
--   SELECT "GeocodePrecision", COUNT(*) FROM public."MarketPrices" GROUP BY 1 ORDER BY 2 DESC;
--
-- Coordinates shared by many listings (the fallback signature):
--   SELECT "Latitude", "Longitude", COUNT(*) n FROM public."MarketPrices"
--   GROUP BY 1,2 HAVING COUNT(*) > 5 ORDER BY n DESC LIMIT 20;
--
-- District distribution once unreliable rows are excluded:
--   SELECT o."Naziv", COUNT(*) FROM public."MarketPrices" mp
--   JOIN public."Admin_opcine" o ON o."id" = mp."OpcinaId"
--   WHERE mp."GeocodePrecision" IN ('exact','street')
--   GROUP BY 1 ORDER BY 2 DESC;
