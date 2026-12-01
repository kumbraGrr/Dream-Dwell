-- ═══════════════════════════════════════════════════════════════════════════
-- INFORMATIVNI SLOJEVI: PRIKAZNI NAZIVI NE ODGOVARAJU STUPCIMA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Izvještaj Korajca 37 (21) i (22):
--     Vodozaštitno područje — VRSTA: Vode · KATEGORIJA: Vodozaštitno područje…
-- a u tablici je KATEGORIJA = „Vode", PODKATEGOR = „Vodozaštitno područje…".
-- Nazivi u "ColumnDisplayNames" su upisani pomaknuto u odnosu na "ColumnNames"
-- (kopirani s drugog sloja istog izvora). Vrijednost je točna, NAZIV nije.
--
-- PRAVILO: prikazni naziv koji je i sam tehnički (bez razmaka, a s „_" ili
-- sav velikim slovima — dakle naziv NEKOG stupca, ne ljudski tekst) zamjenjuje
-- se nazivom izvedenim iz STVARNOG stupca na tom mjestu. Ljudski nazivi (s
-- razmakom ili malim slovima, npr. „Namjena") se ne diraju.
--
-- Pokreni NAKON info-layers-readable-columns.sql (rezervna kopija
-- "Configuration_backup_info_columns" nastaje ondje; ovdje se ne prepisuje).

BEGIN;
SET LOCAL search_path TO public;

CREATE TEMP TABLE _nazivi (col text PRIMARY KEY, label text NOT NULL) ON COMMIT DROP;
INSERT INTO _nazivi (col, label) VALUES
    ('KATEGORIJA', 'Kategorija'),
    ('PODKATEGOR', 'Podkategorija'),
    ('DETALJNA_N', 'Detaljna namjena'),
    ('NAZIV',      'Naziv'),
    ('STATUS',     'Status'),
    ('GODINA_ZA',  'Godina zaštite'),
    ('PPPPO',      'Prostorni plan područja posebnih obilježja'),
    ('VRSTA',      'Vrsta'),
    ('PRIMARNA_N', 'Primarna namjena'),
    ('SEKUNDARNA', 'Sekundarna namjena'),
    ('SIFRA',      'Šifra'),
    ('Skupno_kor', 'Skupina korištenja'),
    ('Status_kor', 'Status korištenja'),
    ('Koristenje', 'Korištenje'),
    ('Skupna_nam', 'Skupina namjene'),
    ('Analitika',  'Analitička namjena'),
    ('Namjena',    'Namjena'),
    ('Ime',        'Naziv');

WITH cols AS (
    SELECT c."Id",
           u.n                                        AS name,
           u.i                                        AS pos,
           coalesce(c."ColumnDisplayNames"[u.i], u.n) AS disp
      FROM public."Configuration" c
      CROSS JOIN LATERAL unnest(c."ColumnNames") WITH ORDINALITY AS u(n, i)
     WHERE c."IsInformationOnly" = true
),
fixed AS (
    SELECT cols."Id",
           array_agg(
               CASE
                   WHEN position(' ' IN cols.disp) = 0
                    AND (position('_' IN cols.disp) > 0 OR cols.disp = upper(cols.disp) OR cols.disp = cols.name)
                   -- Stupac bez upisanog naziva: „NEKI_STUPAC" → „Neki stupac".
                   THEN coalesce(nz.label,
                                 upper(left(replace(lower(cols.name), '_', ' '), 1))
                                 || substr(replace(lower(cols.name), '_', ' '), 2))
                   ELSE cols.disp
               END
               ORDER BY cols.pos
           ) AS new_disp
      FROM cols
      LEFT JOIN _nazivi nz ON lower(nz.col) = lower(cols.name)
     GROUP BY cols."Id"
)
UPDATE public."Configuration" c
   SET "ColumnDisplayNames" = f.new_disp
  FROM fixed f
 WHERE c."Id" = f."Id"
   AND c."ColumnDisplayNames" IS DISTINCT FROM f.new_disp;

-- ═══ SAMOPROVJERA — puca, ne izvještava ═══════════════════════════════════
DO $verify$
DECLARE
    bad text;
BEGIN
    -- Nijedan prikazni naziv ne smije biti tehnički naziv DRUGOG stupca.
    SELECT string_agg(format('%s[%s]=%s', c."Id", u.i, c."ColumnDisplayNames"[u.i]), ', ') INTO bad
      FROM public."Configuration" c
      CROSS JOIN LATERAL unnest(c."ColumnNames") WITH ORDINALITY AS u(n, i)
     WHERE c."IsInformationOnly" = true
       AND c."ColumnDisplayNames"[u.i] IS NOT NULL
       AND position(' ' IN c."ColumnDisplayNames"[u.i]) = 0
       AND position('_' IN c."ColumnDisplayNames"[u.i]) > 0;
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'I dalje tehnički prikazni nazivi: %', bad;
    END IF;

    SELECT string_agg(c."Id"::text, ', ') INTO bad
      FROM public."Configuration" c
     WHERE c."IsInformationOnly" = true
       AND cardinality(c."ColumnDisplayNames") <> cardinality(c."ColumnNames");
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'ColumnNames i ColumnDisplayNames nisu poravnati: %', bad;
    END IF;
END
$verify$;

COMMIT;

-- Pregled (samo čita): stupac do naziva, redom.
SELECT c."Id", c."TableName", u.n AS stupac, c."ColumnDisplayNames"[u.i] AS prikazni_naziv
  FROM public."Configuration" c
  CROSS JOIN LATERAL unnest(c."ColumnNames") WITH ORDINALITY AS u(n, i)
 WHERE c."IsInformationOnly" = true
 ORDER BY c."TableName", u.i;
