-- ═══════════════════════════════════════════════════════════════════════════
-- „KAMPUSIJADA" KAO NAJBLIŽI FAKULTET — SUŽAVANJE VRSTA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU. Idempotentno je. Pokreće se RUČNO.
-- ⚠ POVLAČI DIO `prosiri-vrste-visoka-ucilista.sql`. Pokreni umjesto njega,
--    ili nakon njega — ishod je isti.
--
-- NALAZ (izvještaj za Ulicu Vilima Korajca 37, 21. 9. 2026.)
-- ──────────────────────────────────────────────────────────
-- Sekcija „Fakulteti i visoka učilišta — najbliže" navela je:
--
--     Kampusijada | 299 m
--
-- Kampusijada je studentski festival. Upit nad podacima u krugu od 1,25 km
-- vratio je tri točke, sve `college_university`:
--
--     Galbanum                                        ← nije ustanova
--     Kampusijada                                     ← nije ustanova
--     Odsjek za povijest Fakulteta hrvatskih studija  ← jest
--
-- Dakle `college_university` NE NOSI ODLUKU o razini. Isto vrijedi za
-- `college`: pod njim stoje i „Edukacijsko-rehabilitacijski fakultet" i
-- „Callegari" i „DMD Naturalis".
--
-- ZAŠTO TO NIJE SAMO KOZMETIKA
-- ────────────────────────────
-- Kriva točka ne ostaje u svojoj tablici. „Najbliža škola / vrtić" bira se po
-- SEMANTIČKOJ OZNACI CIJELE KATEGORIJE (`walkability-edu` / `education`), ne
-- po razvrstavanju u sekciji obrazovanja — pa je Kampusijada postala i
-- „najbliža škola / vrtić na 299 m", i podigla „6/6 osnovnih dnevnih sadržaja
-- u pješačkom dometu". Stvarno najbliža obrazovna ustanova je vrtić Kockica
-- na 564 m.
--
-- Razvrstavanje u pregledniku ovo NE MOŽE popraviti: dok je točka u
-- obrazovnoj kategoriji, ulazi u taj izbor. Mora izaći iz kategorije.
--
-- ŠTO SE GUBI — IZRIJEKOM
-- ───────────────────────
-- Gube se stvarna visoka učilišta koja u podacima stoje pod `college` i
-- `college_university`, među njima „Odsjek za povijest Fakulteta hrvatskih
-- studija", „Edukacijsko-rehabilitacijski fakultet" i „Poslovno učilište
-- Filaks". To je svjestan ustupak: izvještaj se prodaje, a izostala ustanova
-- je manja greška od izmišljene, koja usto kvari još dva retka.
--
-- Ispravno dugoročno rješenje je da vrstu POTVRĐUJE NAZIV (konfiguracijski
-- filtar po imenu, ili čišćenje izvora). Dok toga nema, vrijedi uži skup.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL search_path TO public;


-- ═══ 0. STANJE PRIJE ═══════════════════════════════════════════════════════

SELECT "Id", COALESCE("UserFriendlyName", "TableName") AS sloj, "TypeValues" AS vrste
FROM public."Configuration"
WHERE "TableName" = 'POI_fresh'
  AND "TypeValues" IS NOT NULL
  AND "TypeValues"::text[] && ARRAY['university', 'college', 'college_university']::text[];


-- ═══ 1. SUZI NA VRSTE KOJE NOSE ODLUKU ═════════════════════════════════════
-- `university` (74 retka, uzorak „Agronomski fakultet") pokazao se pouzdanim.
-- `medical_school` i `law_schools` su nedvosmisleni već po nazivu vrste.

UPDATE public."Configuration"
SET "TypeValues" = ARRAY['law_schools', 'medical_school', 'university']::text[]
WHERE "TableName" = 'POI_fresh'
  AND "TypeValues" IS NOT NULL
  AND "TypeValues"::text[] && ARRAY['university']::text[]
  AND "TypeValues"::text[] && ARRAY['college', 'college_university']::text[];


-- ═══ 2. SAMOPROVJERA — PUCA, NE IZVJEŠTAVA ═════════════════════════════════

DO $provjera$
DECLARE
    jos_siroko int;
    ima_sloj   int;
BEGIN
    SELECT count(*) INTO jos_siroko
    FROM public."Configuration"
    WHERE "TableName" = 'POI_fresh'
      AND "TypeValues" IS NOT NULL
      AND "TypeValues"::text[] && ARRAY['college', 'college_university']::text[];

    IF jos_siroko > 0 THEN
        RAISE EXCEPTION
            'Migracija nije primijenjena: % konfiguracija jos vuce college/college_university u obrazovnu kategoriju.', jos_siroko;
    END IF;

    SELECT count(*) INTO ima_sloj
    FROM public."Configuration"
    WHERE "TableName" = 'POI_fresh'
      AND "TypeValues"::text[] @> ARRAY['university']::text[]
      AND "ShowToClient" IS DISTINCT FROM false;

    IF ima_sloj = 0 THEN
        RAISE EXCEPTION
            'Sloj visokih ucilista je nestao ili je ugasen — suzavanje je otislo predaleko.';
    END IF;
END
$provjera$;


-- ═══ 3. STANJE NAKON ═══════════════════════════════════════════════════════

SELECT "Id", COALESCE("UserFriendlyName", "TableName") AS sloj, "TypeValues" AS vrste
FROM public."Configuration"
WHERE "TableName" = 'POI_fresh'
  AND "TypeValues"::text[] && ARRAY['university']::text[];

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- PROVJERA NA PODACIMA — pokrenuti ODVOJENO, s koordinatama adrese
-- ═══════════════════════════════════════════════════════════════════════════
-- Mora ostati BEZ Kampusijade i Galbanuma:
--
--   SELECT fclass, name
--   FROM public."POI_fresh"
--   WHERE lower(fclass) IN ('university','medical_school','law_schools')
--     AND ST_DWithin(
--           ST_SetSRID(geom, 3765),
--           ST_Transform(ST_SetSRID(ST_MakePoint(15.883242, 45.803697), 4326), 3765),
--           1250)
--   ORDER BY 1, 2;
--
-- ⚠ Nakon ove izmjene treba PONOVNI IZRAČUN hexa: obrazovna kategorija je
--    izgubila točke, pa se mijenja i ocjena. Isti postupak kao za 3.2, s novom
--    verzijom. V. SCORING_ALGORITHM.md.
-- ═══════════════════════════════════════════════════════════════════════════
