-- ═══════════════════════════════════════════════════════════════════════════
-- INFORMATIVNI SLOJEVI: SAKRIJ ŠIFRE, DAJ STUPCIMA ČITLJIVE NAZIVE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Izvještaj (1.9) je pisao „Vodonosno područje — VRSTA: 2". Popis šifri iz
-- baze (create-column-value-labels.sql, korak 2) pokazuje da su VRSTA,
-- PRIMARNA_N, SEKUNDARNA i SIFRA ŠIFRE VRSTE SLOJA iz legende prostornog plana:
-- unutar jedne tablice imaju (gotovo) uvijek istu vrijednost, a isto značenje
-- već riječima nose KATEGORIJA / PODKATEGOR / DETALJNA_N. Kupcu ne kažu ništa.
--
-- ŠTO RADI (samo konfiguracije s "IsInformationOnly" = true):
--   1. sprema stare nizove stupaca u rezervnu tablicu (jednom — za povrat);
--   2. iz "ColumnNames" i "ColumnDisplayNames" izbaci šifrarske stupce, ISTI
--      indeks iz oba niza (moraju ostati poravnati), osim ako je stupac
--      TypeColumn ili bi konfiguraciji ostao nula stupaca;
--   3. prikaznom nazivu koji je i dalje sirov (jednak DB nazivu) da hrvatski
--      naziv. Ručno upisani prikazni nazivi se NE diraju.
--
-- Popis stupaca i naziva je početna vrijednost za zagrebačke/županijske
-- slojeve; drugi izvor dopisuje svoje u dva VALUES bloka ispod.
--
-- POVRAT: UPDATE public."Configuration" c SET "ColumnNames" = b."ColumnNames",
--         "ColumnDisplayNames" = b."ColumnDisplayNames"
--         FROM public."Configuration_backup_info_columns" b WHERE b."Id" = c."Id";
--
-- Backend ne treba rebuild (samo konfiguracija), ali novi izvještaj da.

BEGIN;
SET LOCAL search_path TO public;

-- 1. Rezervna kopija — samo pri PRVOM pokretanju, da drugo ne pregazi original.
CREATE TABLE IF NOT EXISTS public."Configuration_backup_info_columns" AS
SELECT "Id", "TableName", "ColumnNames", "ColumnDisplayNames", now() AS "SavedAt"
  FROM public."Configuration"
 WHERE "IsInformationOnly" = true;

CREATE TEMP TABLE _sakrij (col text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _sakrij (col) VALUES
    ('VRSTA'), ('PRIMARNA_N'), ('SEKUNDARNA'), ('SIFRA');

CREATE TEMP TABLE _nazivi (col text PRIMARY KEY, label text NOT NULL) ON COMMIT DROP;
INSERT INTO _nazivi (col, label) VALUES
    ('KATEGORIJA', 'Kategorija'),
    ('PODKATEGOR', 'Podkategorija'),
    ('DETALJNA_N', 'Detaljna namjena'),
    ('NAZIV',      'Naziv'),
    ('STATUS',     'Status'),
    ('GODINA_ZA',  'Godina zaštite'),
    ('PPPPO',      'Prostorni plan područja posebnih obilježja'),
    ('Skupno_kor', 'Skupina korištenja'),
    ('Status_kor', 'Status korištenja'),
    ('Koristenje', 'Korištenje'),
    ('Skupna_nam', 'Skupina namjene'),
    ('Analitika',  'Analitička namjena'),
    ('Namjena',    'Namjena'),
    ('Ime',        'Naziv');

-- 2 + 3. Novi nizovi po konfiguraciji, poredak očuvan (WITH ORDINALITY).
WITH cols AS (
    SELECT c."Id",
           u.n                                           AS name,
           u.i                                           AS pos,
           coalesce(c."ColumnDisplayNames"[u.i], u.n)    AS disp,
           c."TypeColumn"
      FROM public."Configuration" c
      CROSS JOIN LATERAL unnest(c."ColumnNames") WITH ORDINALITY AS u(n, i)
     WHERE c."IsInformationOnly" = true
),
kept AS (
    SELECT cols.*,
           NOT (
               upper(cols.name) IN (SELECT upper(col) FROM _sakrij)
               AND cols.name IS DISTINCT FROM cols."TypeColumn"
           ) AS keep
      FROM cols
),
rebuilt AS (
    SELECT k."Id",
           array_agg(k.name ORDER BY k.pos) FILTER (WHERE k.keep) AS new_names,
           array_agg(
               CASE WHEN k.disp = k.name AND nz.label IS NOT NULL THEN nz.label ELSE k.disp END
               ORDER BY k.pos
           ) FILTER (WHERE k.keep) AS new_disp
      FROM kept k
      LEFT JOIN _nazivi nz ON lower(nz.col) = lower(k.name)
     GROUP BY k."Id"
)
UPDATE public."Configuration" c
   SET "ColumnNames"        = r.new_names,
       "ColumnDisplayNames" = r.new_disp
  FROM rebuilt r
 WHERE c."Id" = r."Id"
   AND r.new_names IS NOT NULL                      -- nikad nula stupaca
   AND (c."ColumnNames" IS DISTINCT FROM r.new_names
        OR c."ColumnDisplayNames" IS DISTINCT FROM r.new_disp);

-- ═══ SAMOPROVJERA — puca, ne izvještava ═══════════════════════════════════
DO $verify$
DECLARE
    bad text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = 'Configuration_backup_info_columns') THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: nema rezervne kopije';
    END IF;

    -- Nizovi moraju ostati iste duljine, inače se vrijednosti i nazivi razmaknu.
    SELECT string_agg(c."Id"::text, ', ') INTO bad
      FROM public."Configuration" c
     WHERE c."IsInformationOnly" = true
       AND cardinality(c."ColumnDisplayNames") <> cardinality(c."ColumnNames");
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'ColumnNames i ColumnDisplayNames nisu poravnati za konfiguracije: %', bad;
    END IF;

    SELECT string_agg(c."Id"::text, ', ') INTO bad
      FROM public."Configuration" c
     WHERE c."IsInformationOnly" = true
       AND EXISTS (SELECT 1 FROM unnest(c."ColumnNames") n
                    WHERE upper(n) IN (SELECT upper(col) FROM _sakrij)
                      AND n IS DISTINCT FROM c."TypeColumn")
       -- Sloj koji ima SAMO šifre (npr. jedini stupac SIFRA) namjerno ostaje.
       AND EXISTS (SELECT 1 FROM unnest(c."ColumnNames") n
                    WHERE upper(n) NOT IN (SELECT upper(col) FROM _sakrij));
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'Šifrarski stupci nisu uklonjeni iz konfiguracija: %', bad;
    END IF;
END
$verify$;

COMMIT;

-- Pregled (samo čita):
SELECT c."Id", c."TableName", c."ColumnNames", c."ColumnDisplayNames"
  FROM public."Configuration" c
 WHERE c."IsInformationOnly" = true
 ORDER BY c."TableName";
