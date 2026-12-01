-- ═══════════════════════════════════════════════════════════════════════════
-- ŠIFRARNIK VRIJEDNOSTI STUPACA  (ColumnValueLabels)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Informativni slojevi nose šifre („Vodonosno područje — VRSTA: 2") koje
-- kupcu ništa ne znače. Ova tablica kaže: u tablici T, stupcu S, šifra K znači
-- „naziv". `POST /api/Config/get-polygons` šifru zamijeni nazivom prije slanja
-- (ConfigController → ColumnValueLabeler), pa je vide karta, Details i sva tri
-- formata izvještaja. Šifra koje nema ovdje ostaje kakva jest.
--
-- TableName i ColumnName su STVARNI nazivi iz baze — isti kao u
-- Configuration."TableName" i Configuration."ColumnNames" (ne prikazni nazivi).
-- Velika/mala slova se ne razlikuju.
--
-- Nakon pokretanja: backend treba REBUILD (novi kod čita tablicu). Dok tablice
-- nema, backend radi kao i dosad — samo bez naziva.

BEGIN;
SET LOCAL search_path TO public;

CREATE TABLE IF NOT EXISTS public."ColumnValueLabels" (
    "Id"         serial       PRIMARY KEY,
    "TableName"  varchar(200) NOT NULL,
    "ColumnName" varchar(200) NOT NULL,
    "Code"       varchar(200) NOT NULL,
    "Label"      varchar(500) NOT NULL
);

-- Jedna šifra = jedan naziv. Ključ je bez obzira na velika/mala slova, kao i
-- usporedba u backendu.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_ColumnValueLabels_Table_Column_Code"
    ON public."ColumnValueLabels" (lower("TableName"), lower("ColumnName"), "Code");

DO $verify$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'ColumnValueLabels' AND column_name = 'Label'
    ) THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: nema tablice ColumnValueLabels';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = 'IX_ColumnValueLabels_Table_Column_Code'
    ) THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: nema jedinstvenog indeksa šifrarnika';
    END IF;
END
$verify$;

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- KORAK 2 — KOJE ŠIFRE POSTOJE (samo čita)
-- ═══════════════════════════════════════════════════════════════════════════
-- Za svaki stupac informativnih slojeva izlista različite vrijednosti, ali
-- samo stupce s najviše 30 različitih vrijednosti (šifre, ne imena).
-- Stupac `vec_u_sifrarniku` pokazuje što je već upisano.

CREATE TEMP TABLE IF NOT EXISTS _sifre (
    tablica text, stupac text, sifra text, broj bigint
);
TRUNCATE _sifre;

DO $list$
DECLARE
    cfg  record;
    col  text;
    n    bigint;
BEGIN
    FOR cfg IN
        SELECT DISTINCT "TableName", unnest("ColumnNames") AS col
          FROM public."Configuration"
         WHERE "IsInformationOnly" = true
    LOOP
        col := cfg.col;
        BEGIN
            EXECUTE format('SELECT count(DISTINCT %I) FROM public.%I', col, cfg."TableName") INTO n;
            IF n BETWEEN 1 AND 30 THEN
                EXECUTE format(
                    'INSERT INTO _sifre SELECT %L, %L, %I::text, count(*) FROM public.%I GROUP BY %I',
                    cfg."TableName", col, col, cfg."TableName", col);
            END IF;
        EXCEPTION WHEN undefined_table OR undefined_column THEN
            RAISE NOTICE 'Preskačem %.% — nema tablice ili stupca', cfg."TableName", col;
        END;
    END LOOP;
END
$list$;

SELECT s.tablica, s.stupac, s.sifra, s.broj,
       l."Label" AS vec_u_sifrarniku
  FROM _sifre s
  LEFT JOIN public."ColumnValueLabels" l
    ON lower(l."TableName") = lower(s.tablica)
   AND lower(l."ColumnName") = lower(s.stupac)
   AND l."Code" = s.sifra
 ORDER BY s.tablica, s.stupac, s.sifra;


-- ═══════════════════════════════════════════════════════════════════════════
-- KORAK 3 — UPIŠI NAZIVE (predložak)
-- ═══════════════════════════════════════════════════════════════════════════
-- Iz koraka 2 prepiši tablicu/stupac/šifru i upiši značenje iz dokumentacije
-- izvornog sloja. ON CONFLICT → ponovno pokretanje samo ažurira naziv.
-- Primjer (tablica i značenje su ZAMJENSKI — provjeri u koraku 2 i u izvoru):
--
-- INSERT INTO public."ColumnValueLabels" ("TableName", "ColumnName", "Code", "Label") VALUES
--     ('<tablica vodonosnog područja>', 'VRSTA', '1', '<značenje šifre 1>'),
--     ('<tablica vodonosnog područja>', 'VRSTA', '2', '<značenje šifre 2>')
-- ON CONFLICT (lower("TableName"), lower("ColumnName"), "Code")
-- DO UPDATE SET "Label" = EXCLUDED."Label";
