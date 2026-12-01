-- Status of the three MarketPrice migrations. Read-only — changes nothing.
--
-- Run this against the database the BACKEND uses. Confirm it is the right one:
--     docker exec production_backend printenv ConnectionStrings__DreamDwellDatabase
--
-- Every row prints an expected value next to the actual one, so a mismatch is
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
    -- ── 1. add-marketprice-spatial-and-provenance.sql ────────────────────────
    SELECT 1 AS ord,
           '1. stupci (GeocodePrecision, LocationText, SettlementId, OpcinaId, geom_4326)' AS provjera,
           COUNT(*)::text AS stanje,
           '5'            AS ocekivano
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'MarketPrices'
       AND column_name IN ('GeocodePrecision','LocationText','SettlementId','OpcinaId','geom_4326')

    UNION ALL
    SELECT 2, '1. trigger trg_marketprice_areas',
           COUNT(*)::text, '1'
      FROM pg_trigger WHERE tgname = 'trg_marketprice_areas'

    UNION ALL
    SELECT 3, '1. prostorni indeks na MarketPrices.geom_4326',
           COUNT(*)::text, '1'
      FROM pg_indexes
     WHERE schemaname = 'public' AND indexname = 'ix_marketprices_geom_4326'

    UNION ALL
    SELECT 4, '1. oglasi pridruženi općini (OpcinaId popunjen)',
           CASE WHEN COUNT(*) > 0 THEN 'ima' ELSE 'nema' END, 'ima'
      FROM public."MarketPrices" WHERE "OpcinaId" IS NOT NULL

    -- ── 2. harden-marketprice-geocode-precision.sql ──────────────────────────
    UNION ALL
    SELECT 5, '2. GeocodePrecision je NOT NULL',
           is_nullable, 'NO'
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'MarketPrices'
       AND column_name = 'GeocodePrecision'

    UNION ALL
    SELECT 6, '2. GeocodePrecision ima DEFAULT',
           CASE WHEN column_default IS NULL THEN 'nema' ELSE 'ima' END, 'ima'
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'MarketPrices'
       AND column_name = 'GeocodePrecision'

    -- ── 3. add-marketprice-levels-config.sql ─────────────────────────────────
    UNION ALL
    SELECT 7, '3. tablica MarketPriceLevels postoji',
           CASE WHEN to_regclass('public."MarketPriceLevels"') IS NULL
                THEN 'nema' ELSE 'ima' END, 'ima'

    UNION ALL
    SELECT 8, '3. broj razina',
           COALESCE((SELECT COUNT(*)::text FROM public."MarketPriceLevels"), '0'), '3'
) t
ORDER BY ord;

-- ─────────────────────────────────────────────────────────────────────────────
-- Geocode quality — the numbers behind the report's price levels
-- ─────────────────────────────────────────────────────────────────────────────
SELECT "GeocodePrecision",
       COUNT(*)                                                   AS oglasa,
       ROUND(100.0 * COUNT(*) / NULLIF(SUM(COUNT(*)) OVER (), 0), 1) AS postotak
  FROM public."MarketPrices"
 GROUP BY 1
 ORDER BY 2 DESC;

-- ─────────────────────────────────────────────────────────────────────────────
-- The active chain, in the order the report will try it
-- ─────────────────────────────────────────────────────────────────────────────
SELECT "SortOrder"          AS redoslijed,
       "LevelKey"           AS razina,
       "DisplayLabel"       AS naziv_u_izvjestaju,
       "MinListings"        AS min_oglasa,
       "AllowedPrecisions"  AS dopustene_preciznosti,
       "IsEnabled"          AS ukljucena
  FROM public."MarketPriceLevels"
 ORDER BY "SortOrder";

-- ─────────────────────────────────────────────────────────────────────────────
-- What each enabled level would actually find, per area, for flats.
-- Areas listed here are the ones that would clear their own MinListings.
-- If this comes back empty for 'district', the report falls through to the
-- city-wide figure — that is the mechanism, not a bug.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT o."Naziv"                                            AS podrucje,
       COUNT(*)                                             AS oglasa,
       ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 0) AS medijan_eur_m2
  FROM public."MarketPrices" mp
  JOIN public."Admin_opcine" o ON o."id" = mp."OpcinaId"
 WHERE mp."PropertyType" = 'stan'
   AND mp."PricePerM2" IS NOT NULL
   AND mp."GeocodePrecision" = ANY (
         COALESCE((SELECT "AllowedPrecisions" FROM public."MarketPriceLevels"
                    WHERE "LevelKey" = 'district'), ARRAY['exact','street']))
 GROUP BY 1
HAVING COUNT(*) >= COALESCE((SELECT "MinListings" FROM public."MarketPriceLevels"
                              WHERE "LevelKey" = 'district'), 5)
 ORDER BY 2 DESC;
