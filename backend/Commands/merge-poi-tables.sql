-- =============================================================================
-- Merge POI_point + POI_point2 → POI_merged  (deduplicated)
-- =============================================================================
--
-- Duplicate detection – two POIs are duplicates when ALL conditions hold:
--   1. Same fclass  (exact, case-insensitive)
--   2. Within 50 metres of each other  (HTRS96 → metres)
--   3. Similar name  (trigram similarity ≥ 0.4, or both NULL/empty)
--
-- Requires: pg_trgm extension
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Show source counts
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE cnt1 int; cnt2 int;
BEGIN
  SELECT count(*) INTO cnt1 FROM public."POI_point";
  SELECT count(*) INTO cnt2 FROM public."POI_point2";
  RAISE NOTICE 'Source: POI_point = %   POI_point2 = %', cnt1, cnt2;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Create the merged table
-- ─────────────────────────────────────────────────────────────────────────────
DROP TABLE IF EXISTS public."POI_merged" CASCADE;

CREATE TABLE public."POI_merged" (
    id_0       SERIAL PRIMARY KEY,
    geom       geometry(Point, 3765) NOT NULL,

    -- Core (required)
    fclass     varchar(80)  NOT NULL,
    name       varchar(254),

    -- Provenance
    source     varchar(20),
    osm_id     varchar(80),
    code       integer,

    -- Extra fields (from POI_point2; NULL for POI_point rows)
    categories varchar(200),
    websites   varchar(254),
    phones     varchar(80),
    emails     varchar(80),
    brand      varchar(144),
    addresses  varchar(254),

    -- Validation (from POI_point; defaults for POI_point2)
    validated  boolean DEFAULT false,
    "isValid"  boolean DEFAULT false
);

ALTER TABLE public."POI_merged" OWNER TO postgres;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Pour both tables into a staging temp table (no dedup yet)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE _poi_staging (
    src_id     int,
    geom       geometry(Point, 3765),
    fclass     varchar(80),
    name       varchar(254),
    source     varchar(20),
    osm_id     varchar(80),
    code       integer,
    categories varchar(200),
    websites   varchar(254),
    phones     varchar(80),
    emails     varchar(80),
    brand      varchar(144),
    addresses  varchar(254),
    validated  boolean,
    "isValid"  boolean,
    -- richness score: how many useful fields are filled
    richness   int DEFAULT 0
) ON COMMIT DROP;

INSERT INTO _poi_staging
  (src_id, geom, fclass, name, source, osm_id, code, validated, "isValid")
SELECT
  id_0, geom,
  COALESCE(fclass, 'unknown'), name,
  'POI_point', osm_id, code,
  COALESCE(validated, false),
  COALESCE("isValid", false)
FROM public."POI_point"
WHERE geom IS NOT NULL
  AND fclass IS NOT NULL AND fclass <> '';

INSERT INTO _poi_staging
  (src_id, geom, fclass, name, source, osm_id, code,
   categories, websites, phones, emails, brand, addresses)
SELECT
  id_0, geom,
  COALESCE(fclass, 'unknown'), name,
  'POI_point2', osm_id, code::int,
  categories, websites, phones, emails, brand, addresses
FROM public."POI_point2"
WHERE geom IS NOT NULL
  AND fclass IS NOT NULL AND fclass <> '';

-- Compute richness (more filled fields = better record)
UPDATE _poi_staging SET richness =
  (CASE WHEN name       IS NOT NULL AND name       <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN osm_id     IS NOT NULL AND osm_id     <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN categories IS NOT NULL AND categories <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN websites   IS NOT NULL AND websites   <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN phones     IS NOT NULL AND phones     <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN emails     IS NOT NULL AND emails     <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN brand      IS NOT NULL AND brand      <> '' THEN 1 ELSE 0 END) +
  (CASE WHEN addresses  IS NOT NULL AND addresses  <> '' THEN 1 ELSE 0 END);

-- Spatial index on staging for fast ST_DWithin
CREATE INDEX idx_staging_geom ON _poi_staging USING GIST (geom);
CREATE INDEX idx_staging_fclass ON _poi_staging (LOWER(fclass));

DO $$
DECLARE cnt int;
BEGIN
  SELECT count(*) INTO cnt FROM _poi_staging;
  RAISE NOTICE 'Staging total (before dedup): %', cnt;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Deduplicate: assign a cluster_id to each group of duplicates,
--    then keep only the richest row per cluster.
-- ─────────────────────────────────────────────────────────────────────────────

-- Add a sequential row id and cluster column
ALTER TABLE _poi_staging ADD COLUMN row_id SERIAL;
ALTER TABLE _poi_staging ADD COLUMN cluster_id int;
UPDATE _poi_staging SET cluster_id = row_id;

-- Helper function: are two names "similar enough"?
CREATE OR REPLACE FUNCTION _names_match(a text, b text) RETURNS boolean AS $$
BEGIN
  IF COALESCE(NULLIF(TRIM(a), ''), NULL) IS NULL
     AND COALESCE(NULLIF(TRIM(b), ''), NULL) IS NULL THEN
    RETURN true;
  END IF;
  IF a IS NULL OR b IS NULL THEN
    RETURN false;
  END IF;
  RETURN similarity(LOWER(a), LOWER(b)) >= 0.4;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Propagate cluster ids: for each duplicate pair, the one with lower cluster_id wins.
-- Iterate until no more merges happen (handles transitive chains).
DO $$
DECLARE
  updated int := 1;
  iteration int := 0;
BEGIN
  WHILE updated > 0 LOOP
    iteration := iteration + 1;

    WITH pairs AS (
      SELECT DISTINCT ON (GREATEST(a.row_id, b.row_id))
        a.row_id AS keeper_row,
        b.row_id AS dup_row,
        LEAST(a.cluster_id, b.cluster_id) AS new_cluster
      FROM _poi_staging a
      JOIN _poi_staging b
        ON b.row_id > a.row_id
        AND LOWER(a.fclass) = LOWER(b.fclass)
        AND ST_DWithin(a.geom, b.geom, 50)
        AND _names_match(a.name, b.name)
      WHERE a.cluster_id <> b.cluster_id
         OR a.cluster_id <> LEAST(a.cluster_id, b.cluster_id)
      ORDER BY GREATEST(a.row_id, b.row_id), LEAST(a.cluster_id, b.cluster_id)
    )
    UPDATE _poi_staging s
    SET cluster_id = p.new_cluster
    FROM pairs p
    WHERE s.row_id IN (p.keeper_row, p.dup_row)
      AND s.cluster_id <> p.new_cluster;

    GET DIAGNOSTICS updated = ROW_COUNT;
    RAISE NOTICE '  Dedup iteration %: % rows re-clustered', iteration, updated;

    IF iteration > 20 THEN
      RAISE NOTICE '  Stopping after 20 iterations (safety limit)';
      EXIT;
    END IF;
  END LOOP;

  RAISE NOTICE 'Dedup converged after % iterations', iteration;
END $$;

DO $$
DECLARE total int; clusters int; dupes int;
BEGIN
  SELECT count(*), count(DISTINCT cluster_id) INTO total, clusters FROM _poi_staging;
  dupes := total - clusters;
  RAISE NOTICE 'Total rows: %   Unique clusters: %   Duplicates to remove: %', total, clusters, dupes;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Insert the best row per cluster into POI_merged
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO public."POI_merged"
  (geom, fclass, name, source, osm_id, code,
   categories, websites, phones, emails, brand, addresses,
   validated, "isValid")
SELECT DISTINCT ON (cluster_id)
  geom, fclass, name, source, osm_id, code,
  categories, websites, phones, emails, brand, addresses,
  COALESCE(validated, false),
  COALESCE("isValid", false)
FROM _poi_staging
ORDER BY
  cluster_id,
  richness DESC,            -- most complete record first
  source DESC,              -- 'POI_point2' > 'POI_point' (has extra fields)
  row_id ASC;               -- tiebreaker: original order

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Indexes on final table
-- ─────────────────────────────────────────────────────────────────────────────
CREATE INDEX idx_poi_merged_geom       ON public."POI_merged" USING GIST (geom);
CREATE INDEX idx_poi_merged_fclass     ON public."POI_merged" (LOWER(fclass));
CREATE INDEX idx_poi_merged_name_trgm  ON public."POI_merged" USING GIN (name gin_trgm_ops);

SELECT setval(
  pg_get_serial_sequence('public."POI_merged"', 'id_0'),
  COALESCE((SELECT MAX(id_0) FROM public."POI_merged"), 0) + 1,
  false
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Summary
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE cnt int;
BEGIN
  SELECT count(*) INTO cnt FROM public."POI_merged";
  RAISE NOTICE '═══ POI_merged final count: % ═══', cnt;
END $$;

SELECT source, count(*) AS rows, count(DISTINCT fclass) AS fclasses
FROM public."POI_merged"
GROUP BY source ORDER BY source;

SELECT fclass, count(*) AS cnt
FROM public."POI_merged"
GROUP BY fclass ORDER BY cnt DESC
LIMIT 30;

-- Cleanup helper
DROP FUNCTION IF EXISTS _names_match(text, text);

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. (OPTIONAL) Point Configuration at the new table
--    Uncomment ONLY after you've verified the merge looks correct!
-- ─────────────────────────────────────────────────────────────────────────────
-- BEGIN;
--   UPDATE public."Configuration"
--   SET "TableName" = 'POI_merged'
--   WHERE "TableName" IN ('POI_point', 'POI_point2')
--     AND "GeomType" = 'Point';
--
--   SELECT "Id", "TableName", "CategoryId", "GeomType"
--   FROM public."Configuration"
--   WHERE "TableName" IN ('POI_merged', 'POI_point', 'POI_point2');
-- COMMIT;
