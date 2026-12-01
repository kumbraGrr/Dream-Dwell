-- ═══════════════════════════════════════════════════════════════════════════
-- GiST indeks na "geom" za SVAKU tablicu iz "Configuration"
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ZAŠTO: `get-points` i `get-polygons` filtriraju svaki sloj prostorno
--      (ST_Within / ST_Intersects s 15-minutnom izokronom). Bez indeksa je to
--      puni sken tablice, sloj po sloj — 27. 10. 2026. je 35 od 54
--      konfiguriranih tablica bilo bez GiST indeksa na "geom". Upit u kodu je
--      u isto vrijeme prepravljen da indeks SMIJE koristiti (ConfigurationService
--      .SpatialPredicate — prije je `ST_SetSRID(geom, 3765)` nad stupcem
--      onemogućavao indeks i kad postoji).
--
-- ŠTO SE NE MIJENJA: podaci i rezultati upita. Indeks je samo brži put do
--      istih redaka.
--
-- PRENOSIVO: popis tablica dolazi iz "Configuration", ne iz koda — drugi grad
--      s drugim imenima tablica dobije indekse istom skriptom.
--
-- IDEMPOTENTNO: CREATE INDEX IF NOT EXISTS; tablica koja već ima GiST na
--      "geom" (pod bilo kojim imenom) preskače se. Smije se pokrenuti dvaput.
--
-- TRAJANJE: velike tablice (POI_fresh i sl.) mogu trajati koju minutu i za to
--      vrijeme ZAKLJUČAVAJU pisanje u tu tablicu (čitanje radi). Pokreni kad
--      se ne uvozi. CONCURRENTLY nije moguć unutar DO bloka/transakcije.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;
SET LOCAL search_path TO public;

DO $migrate$
DECLARE
    t text;
    idx text;
    created int := 0;
BEGIN
    FOR t IN
        SELECT DISTINCT c."TableName"
          FROM public."Configuration" c
          JOIN geometry_columns g
            ON g.f_table_schema = 'public'
           AND g.f_table_name = c."TableName"
           AND g.f_geometry_column = 'geom'
         ORDER BY 1
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_index ix
              JOIN pg_class tc ON tc.oid = ix.indrelid
              JOIN pg_namespace ns ON ns.oid = tc.relnamespace
              JOIN pg_class ic ON ic.oid = ix.indexrelid
              JOIN pg_am am ON am.oid = ic.relam
              JOIN pg_attribute a ON a.attrelid = tc.oid AND a.attnum = ANY (ix.indkey)
             WHERE ns.nspname = 'public' AND tc.relname = t
               AND am.amname = 'gist' AND a.attname = 'geom'
        ) THEN
            -- Ime ≤ 63 znaka (granica PostgreSQL-a).
            idx := left('ix_' || lower(t), 55) || '_geom_gist';
            EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I USING GIST (geom)', idx, t);
            EXECUTE format('ANALYZE public.%I', t);
            created := created + 1;
            RAISE NOTICE 'GiST indeks dodan: %', t;
        END IF;
    END LOOP;
    RAISE NOTICE 'Gotovo — novih indeksa: %', created;
END
$migrate$;

-- Samoprovjera koja PUCA: nijedna konfigurirana tablica s "geom" ne smije
-- ostati bez GiST indeksa na tom stupcu.
DO $verify$
DECLARE
    missing text;
BEGIN
    SELECT string_agg(DISTINCT c."TableName", ', ')
      INTO missing
      FROM public."Configuration" c
      JOIN geometry_columns g
        ON g.f_table_schema = 'public' AND g.f_table_name = c."TableName" AND g.f_geometry_column = 'geom'
     WHERE NOT EXISTS (
            SELECT 1 FROM pg_index ix
              JOIN pg_class tc ON tc.oid = ix.indrelid
              JOIN pg_namespace ns ON ns.oid = tc.relnamespace
              JOIN pg_class ic ON ic.oid = ix.indexrelid
              JOIN pg_am am ON am.oid = ic.relam
              JOIN pg_attribute a ON a.attrelid = tc.oid AND a.attnum = ANY (ix.indkey)
             WHERE ns.nspname = 'public' AND tc.relname = c."TableName"
               AND am.amname = 'gist' AND a.attname = 'geom');
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'Bez GiST indeksa na geom (baza=%): %', current_database(), missing;
    END IF;
    RAISE NOTICE 'OK — sve konfigurirane tablice imaju GiST na geom (baza=%).', current_database();
END
$verify$;

COMMIT;
