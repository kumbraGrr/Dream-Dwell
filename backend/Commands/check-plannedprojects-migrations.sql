-- Status of the planned-project migrations. Read-only — changes nothing.
--
-- Run this against the database the BACKEND uses. Confirm it is the right one:
--     docker exec production_backend printenv ConnectionStrings__DreamDwellDatabase
--
-- Every row prints the expected value next to the actual one, so a mismatch is
-- obvious without remembering what "correct" looks like.

SELECT current_database() AS baza,
       inet_server_port()  AS port,
       current_user        AS korisnik;

SELECT
    provjera,
    stanje,
    ocekivano,
    CASE WHEN stanje = ocekivano THEN 'OK' ELSE '>>> NEDOSTAJE' END AS status
FROM (
    -- ── add-plannedprojects-tables.sql ───────────────────────────────────────
    SELECT 1 AS ord,
           'A. tablica PlannedProjectSources postoji',
           CASE WHEN to_regclass('public."PlannedProjectSources"') IS NULL
                THEN 'nema' ELSE 'ima' END, 'ima'
      FROM (SELECT 1) s

    UNION ALL
    SELECT 2, 'A. tablica PlannedProjectCandidates postoji',
           CASE WHEN to_regclass('public."PlannedProjectCandidates"') IS NULL
                THEN 'nema' ELSE 'ima' END, 'ima'
      FROM (SELECT 1) s

    UNION ALL
    SELECT 3, 'A. natural key (SourceId, ExternalId)',
           COUNT(*)::text, '1'
      FROM pg_constraint
     WHERE conname = 'uq_candidate_source_external'

    UNION ALL
    SELECT 4, 'A. trigger trg_plannedproject_candidate_areas',
           COUNT(*)::text, '1'
      FROM pg_trigger WHERE tgname = 'trg_plannedproject_candidate_areas'

    UNION ALL
    SELECT 5, 'A. prostorni indeks na geom_4326',
           COUNT(*)::text, '1'
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = 'ix_plannedproject_candidates_geom_4326'

    UNION ALL
    SELECT 6, 'A. indeks (SourceId, ReviewStatus)',
           COUNT(*)::text, '1'
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = 'ix_plannedproject_candidates_source_review'

    UNION ALL
    SELECT 7, 'A. geom_4326 je geometry(Geometry, 4326)',
           udt_name, 'geometry'
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'PlannedProjectCandidates'
       AND column_name = 'geom_4326'

    -- ── seed-plannedprojects-sources.sql ─────────────────────────────────────
    UNION ALL
    SELECT 8, 'B. broj izvora (3 Zagreb seed)',
           COALESCE((SELECT COUNT(*)::text FROM public."PlannedProjectSources"), '0'), '3'

    UNION ALL
    SELECT 9, 'B. svi izvori uključeni (IsEnabled)',
           CASE WHEN EXISTS (SELECT 1 FROM public."PlannedProjectSources"
                            WHERE "IsEnabled" = false) THEN 'neki iskljuceni' ELSE 'svi' END,
           'svi'
      FROM (SELECT 1) s

    UNION ALL
    SELECT 10, 'B. izvori imaju FieldMapping',
           COUNT(*)::text, '3'
      FROM public."PlannedProjectSources"
     WHERE "FieldMapping" IS NOT NULL AND "FieldMapping" <> '{}'::jsonb

    -- ── add-plannedproject-source-report-fields.sql (faza D) ─────────────────
    UNION ALL
    SELECT 11, 'D. stupac ReportRadiusMeters (NOT NULL)',
           COALESCE((SELECT is_nullable FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'PlannedProjectSources'
                        AND column_name = 'ReportRadiusMeters'), 'nema'),
           'NO'

    UNION ALL
    SELECT 12, 'D. stupac ReportCitation',
           CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'public' AND table_name = 'PlannedProjectSources'
                                AND column_name = 'ReportCitation')
                THEN 'ima' ELSE 'nema' END,
           'ima'
      FROM (SELECT 1) s

    UNION ALL
    SELECT 13, 'D. brava CK_PlannedProjectSources_ReportRadiusMeters',
           COUNT(*)::text, '1'
      FROM pg_constraint
     WHERE conname = 'CK_PlannedProjectSources_ReportRadiusMeters'
) t
ORDER BY ord;

-- ─────────────────────────────────────────────────────────────────────────────
-- Review queue at a glance — what the importer produced, by status
-- ─────────────────────────────────────────────────────────────────────────────
SELECT "ReviewStatus"  AS status_pregleda,
       COUNT(*)                                                AS kandidata,
       ROUND(100.0 * COUNT(*) / NULLIF(SUM(COUNT(*)) OVER (), 0), 1) AS postotak
  FROM public."PlannedProjectCandidates"
 GROUP BY 1
 ORDER BY 2 DESC;

-- ─────────────────────────────────────────────────────────────────────────────
-- Per source: last run outcome + queue shape
-- ─────────────────────────────────────────────────────────────────────────────
SELECT s."Name"            AS izvor,
       s."IsEnabled"       AS ukljucen,
       s."LastRunStatus"   AS zadnji_run,
       s."LastRunFound"    AS nadjeno,
       s."LastRunNew"      AS novo,
       s."LastRunChanged"  AS promijenjeno,
       (SELECT COUNT(*) FROM public."PlannedProjectCandidates" c WHERE c."SourceId" = s."Id") AS kandidata_ukupno
  FROM public."PlannedProjectSources" s
 ORDER BY s."Id";

-- ─────────────────────────────────────────────────────────────────────────────
-- Location precision distribution — must NOT show city/district fallbacks.
-- Candidates without geometry are 'unknown' and stay off the map.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT "LocationPrecision" AS preciznost,
       COUNT(*)                                                   AS kandidata,
       COUNT(*) FILTER (WHERE geom_4326 IS NULL)                  AS bez_geometrije
  FROM public."PlannedProjectCandidates"
 GROUP BY 1
 ORDER BY 2 DESC;

-- ─────────────────────────────────────────────────────────────────────────────
-- Unmapped categories — RawCategory not covered by any source CategoryMapping.
-- These silently fall through to 'planned-other'; the Manager warns about them,
-- and this query is the SQL-side check of the same thing.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT s."Name"     AS izvor,
       c."RawCategory",
       COUNT(*)     AS kandidata
  FROM public."PlannedProjectCandidates" c
  JOIN public."PlannedProjectSources"   s ON s."Id" = c."SourceId"
 WHERE c."CategoryKey" = 'planned-other'
 GROUP BY 1, 2
 ORDER BY 3 DESC;
