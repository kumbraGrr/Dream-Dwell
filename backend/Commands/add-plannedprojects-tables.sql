-- Planned projects (phase A): scraper sources + candidate queue.
--
-- WHY
-- ───
-- Two new tables, deliberately OUTSIDE the scoring/report pipeline (TASK
-- §0): PlannedProjectSources configures where the importer looks and how it
-- maps fields; PlannedProjectCandidates is the review queue an operator
-- accepts/rejects. Nothing here feeds the location score or the report yet —
-- that is phase D/E, after we see what the data actually looks like.
--
-- Mirrors the MarketPrices spatial pattern (see add-marketprice-spatial-and-
-- provenance.sql): a geom_4326 column + GiST index + denormalised
-- SettlementId/OpcinaId kept current by a trigger, so reads do an equi-join
-- instead of a live point-in-polygon.
--
-- Idempotent: safe to run more than once.

BEGIN;

-- Pin the schema. Without this the script targets whatever search_path the
-- caller happens to have, the self-check at the bottom still passes against
-- the wrong schema, and the application sees no tables.
SET LOCAL search_path TO public;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. PlannedProjectSources — scraper configuration (one row per source)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."PlannedProjectSources" (
    "Id"              bigserial PRIMARY KEY,
    "Name"            text        NOT NULL,
    "SourceType"      text        NOT NULL DEFAULT 'arcgis',   -- arcgis | html | manual
    "Url"             text        NOT NULL,
    "QueryParams"     jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "FieldMapping"    jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "CategoryMapping" jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "StatusMapping"   jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "DefaultConfidence" text      NOT NULL DEFAULT 'medium',
    "IsEnabled"       boolean     NOT NULL DEFAULT true,
    "Notes"           text,
    -- result of the last run, written by the import service
    "LastRunAt"       timestamp,
    "LastRunStatus"   text,        -- ok | error | partial
    "LastRunMessage"  text,
    "LastRunFound"    integer,     -- how many records the source returned
    "LastRunNew"      integer,     -- how many new candidates
    "LastRunChanged"  integer,     -- how many existing rows changed
    "CreatedAt"       timestamp   NOT NULL DEFAULT now(),
    "UpdatedAt"       timestamp   NOT NULL DEFAULT now()
);

COMMENT ON TABLE public."PlannedProjectSources" IS
  'Scraper sources for planned-project candidates. Seed values are for Zagreb; another city replaces them.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. PlannedProjectCandidates — the review queue (one row per imported project)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."PlannedProjectCandidates" (
    "Id"               bigserial PRIMARY KEY,
    "SourceId"         bigint      NOT NULL REFERENCES public."PlannedProjectSources"("Id"),
    "ExternalId"       text        NOT NULL,   -- stable id from the source
    "ContentHash"      text        NOT NULL,   -- hash of the MAPPED content

    "Title"            text        NOT NULL,
    "Description"      text,
    "CategoryKey"      text        NOT NULL DEFAULT 'planned-other',
    "RawCategory"      text,
    "Status"           text        NOT NULL DEFAULT 'unknown',
    "RawStatus"        text,

    "LocationText"     text,
    "Lat"              double precision,
    "Lon"              double precision,
    "geom_4326"        geometry(Geometry, 4326),
    "LocationPrecision" text       NOT NULL DEFAULT 'unknown',
    "SettlementId"     bigint,
    "OpcinaId"         bigint,

    "PlannedYear"      integer,
    "EstimatedValueEur" numeric,

    "SourceUrl"        text,
    "SourceDate"       date,
    "RawJson"          jsonb       NOT NULL,   -- raw source record, for audit

    -- review
    "ReviewStatus"     text        NOT NULL DEFAULT 'novo',
    "ReviewedBy"       text,
    "ReviewedAt"       timestamp,
    "ReviewNote"       text,
    "IsNegativeOverride" boolean,              -- NULL = use category default

    "FirstSeenAt"      timestamp   NOT NULL DEFAULT now(),
    "LastSeenAt"       timestamp   NOT NULL DEFAULT now(),

    CONSTRAINT uq_candidate_source_external UNIQUE ("SourceId", "ExternalId")
);

COMMENT ON TABLE public."PlannedProjectCandidates" IS
  'Imported project candidates awaiting review. Never feeds the score or report.';

-- A candidate is its source + external id: the same record can never duplicate,
-- no matter how many times the importer runs. This is the rule behind the
-- "second run creates no duplicate" acceptance test.
COMMENT ON CONSTRAINT uq_candidate_source_external ON public."PlannedProjectCandidates" IS
  'Natural key (SourceId, ExternalId) — deduplication anchor for re-imports.';

-- ReviewStatus values: novo | prihvaceno | odbijeno | ignorirano | promijenjeno.
-- 'promijenjeno' is set only by the importer, only when ContentHash changes on
-- an already-reviewed row — the operator's earlier decision is preserved but
-- flagged for re-review.
ALTER TABLE public."PlannedProjectCandidates"
  DROP CONSTRAINT IF EXISTS "CK_PlannedProjectCandidates_ReviewStatus";
ALTER TABLE public."PlannedProjectCandidates"
  ADD CONSTRAINT "CK_PlannedProjectCandidates_ReviewStatus"
  CHECK ("ReviewStatus" IN ('novo','prihvaceno','odbijeno','ignorirano','promijenjeno'));

-- LocationPrecision mirrors MarketPrices.GeocodePrecision: close by default.
-- No geometry from the source → NULL coordinate + 'unknown', NEVER a city or
-- district centre. That fallback once put 59.6 % of listings in one district.
ALTER TABLE public."PlannedProjectCandidates"
  DROP CONSTRAINT IF EXISTS "CK_PlannedProjectCandidates_LocationPrecision";
ALTER TABLE public."PlannedProjectCandidates"
  ADD CONSTRAINT "CK_PlannedProjectCandidates_LocationPrecision"
  CHECK ("LocationPrecision" IN ('exact','street','area','district','unknown'));

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Indexes — what the Manager filters and the map queries on
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS ix_plannedproject_candidates_geom_4326
  ON public."PlannedProjectCandidates" USING GIST (geom_4326);

CREATE INDEX IF NOT EXISTS ix_plannedproject_candidates_source_review
  ON public."PlannedProjectCandidates" ("SourceId", "ReviewStatus");

CREATE INDEX IF NOT EXISTS ix_plannedproject_candidates_review
  ON public."PlannedProjectCandidates" ("ReviewStatus");

CREATE INDEX IF NOT EXISTS ix_plannedproject_candidates_category
  ON public."PlannedProjectCandidates" ("CategoryKey");

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Trigger — derive geom_4326 from Lat/Lon when the source gave none, and
--    keep SettlementId/OpcinaId current for every write.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- geom_4326 is a plain column, not GENERATED: ArcGIS may hand us a geometry
-- directly (point, line or polygon). When it does not, we fall back to the
-- point built from Lat/Lon — but ONLY then. A missing coordinate stays NULL
-- with LocationPrecision 'unknown'; we never substitute a centre.

-- PREDUVJET: referentni slojevi moraju imati geom_4326.
--
-- Trigger ispod joina na public."Settlements".geom_4326 i
-- public."Admin_opcine".geom_4326. Te stupce dodaje
-- `add-marketprice-spatial-and-provenance.sql`. Bez njih migracija prolazi
-- uredno, a puca tek pri PRVOM uvozu — dakle daleko od uzroka. Zato provjera
-- ovdje, s porukom koja kaže što pokrenuti.
DO $prereq$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='Settlements' AND column_name='geom_4326'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='Admin_opcine' AND column_name='geom_4326'
  ) THEN
    RAISE EXCEPTION
      'Preduvjet nije ispunjen: Settlements.geom_4326 i/ili Admin_opcine.geom_4326 ne postoje. Prvo pokreni add-marketprice-spatial-and-provenance.sql (baza=%).',
      current_database();
  END IF;
END
$prereq$;

CREATE OR REPLACE FUNCTION public.assign_plannedproject_candidate_areas() RETURNS trigger AS $$
DECLARE
  pt geometry(Point, 4326);
BEGIN
  IF NEW.geom_4326 IS NULL AND NEW."Lat" IS NOT NULL AND NEW."Lon" IS NOT NULL THEN
    NEW.geom_4326 := ST_SetSRID(ST_MakePoint(NEW."Lon", NEW."Lat"), 4326);
  END IF;

  -- Area membership from a representative point of whatever geometry we hold
  -- (point / line / polygon all yield a usable surface point). Re-run on every
  -- write so a corrected coordinate re-joins the right settlement/općina.
  IF NEW.geom_4326 IS NOT NULL AND NOT ST_IsEmpty(NEW.geom_4326) THEN
    pt := ST_PointOnSurface(NEW.geom_4326);

    SELECT s."id" INTO NEW."SettlementId"
      FROM public."Settlements" s
     WHERE s.geom_4326 IS NOT NULL AND ST_Within(pt, s.geom_4326)
     LIMIT 1;

    SELECT o."id" INTO NEW."OpcinaId"
      FROM public."Admin_opcine" o
     WHERE o.geom_4326 IS NOT NULL AND ST_Within(pt, o.geom_4326)
     LIMIT 1;
  ELSE
    NEW."SettlementId" := NULL;
    NEW."OpcinaId"     := NULL;
  END IF;

  IF NEW."LocationPrecision" IS NULL THEN
    NEW."LocationPrecision" := 'unknown';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_plannedproject_candidate_areas ON public."PlannedProjectCandidates";
CREATE TRIGGER trg_plannedproject_candidate_areas
  BEFORE INSERT OR UPDATE OF "Lat", "Lon", geom_4326
  ON public."PlannedProjectCandidates"
  FOR EACH ROW EXECUTE FUNCTION public.assign_plannedproject_candidate_areas();

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Self-check — fail loudly instead of a hollow "COMMIT successful"
-- ─────────────────────────────────────────────────────────────────────────────

DO $verify$
DECLARE
  missing text := '';
BEGIN
  IF to_regclass('public."PlannedProjectSources"') IS NULL THEN
    RAISE EXCEPTION 'Table public."PlannedProjectSources" not found in database %', current_database();
  END IF;
  IF to_regclass('public."PlannedProjectCandidates"') IS NULL THEN
    RAISE EXCEPTION 'Table public."PlannedProjectCandidates" not found in database %', current_database();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'uq_candidate_source_external') THEN
    missing := missing || ' uq_candidate_source_external';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'trg_plannedproject_candidate_areas') THEN
    missing := missing || ' trg_plannedproject_candidate_areas';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes
                  WHERE schemaname = 'public'
                    AND indexname = 'ix_plannedproject_candidates_geom_4326') THEN
    missing := missing || ' ix_plannedproject_candidates_geom_4326';
  END IF;

  IF missing <> '' THEN
    RAISE EXCEPTION 'Planned-project migration incomplete, missing:%  (database=%, schema=public)',
      missing, current_database();
  END IF;

  RAISE NOTICE 'OK — planned-project tables ready in database "%" (schema public).',
    current_database();
END
$verify$;

COMMIT;
