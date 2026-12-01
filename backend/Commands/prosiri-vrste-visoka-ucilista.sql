-- ═══════════════════════════════════════════════════════════════════════════
-- SLOJ „FAKULTETI I VISOKA UČILIŠTA" NE VIDI VEĆINU FAKULTETA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU. Idempotentno je. Pokreće se RUČNO.
--    Pretpostavlja da je `add-config-visoka-ucilista.sql` već prošao.
--
-- NALAZ (mjereno na produkciji `audit-visoka-ucilista.sql`, upit 1c)
-- ──────────────────────────────────────────────────────────────────
-- `POI_fresh` nije OSM tablica nego spoj ČETIRI izvora (`poi_pipeline.py`),
-- pa je rječnik vrsta puno širi od OSM-ovog. Za visoko obrazovanje:
--
--     college_university   230      ← Academy of Music, University of Zagreb
--     university            74      ← Agronomski fakultet
--     college               14      ← Callegari
--     medical_school         8      ← Medicinski fakultet Sveučilišta u Zagrebu
--     law_schools            1      ← Pravni fakultet
--
-- Sloj je dosad vukao samo `{university, college}` — dakle 88 od 327 ustanova.
-- `college_university`, sam za sebe trostruko brojniji od `university`, nije
-- izlazio iz backenda uopće.
--
-- ŠTO SE NAMJERNO NE DODAJE
-- ─────────────────────────
--   • `campus_building` (20) — „zgrada na kampusu" je i menza i dom, ne samo
--     „Akademija likovnih umjetnosti". Vrsta ne nosi odluku; ime je nosi.
--   • `educational_institution` (11) — pokriva i tečajeve i edukacijske
--     centre.
--   • `library` (125) — knjižnica je javni sadržaj, ne visoko učilište.
--   • `driving_school` (81), `music_school` (68), `dance_school` (107),
--     `language_school` (16) — obrazovanje jest, visoko nije. Ako ih se želi
--     prikazivati, idu u VLASTITU kategoriju sa svojom semantičkom oznakom.
--
-- ⚠ FRONTEND MORA PRATITI. `educationClassifier._FCLASS_MAP` je proširen istim
--    vrijednostima; bez toga bi nove točke stigle, ali bi završile u „Ostale
--    obrazovne ustanove" umjesto među fakultetima.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL search_path TO public;


-- ═══ 0. DVOSTRUKO BROJANJE — PROVJERA PRIJE IZMJENE ════════════════════════
-- Vrsta koju već vuče neki drugi sloj ušla bi u zbroj dvaput, a broj sadržaja
-- hrani ocjenu (`CountWeight`). Radije stani nego tiho napuhni ocjenu.

DO $dvostruko$
DECLARE
    sudar text;
BEGIN
    SELECT string_agg(format('Id %s (%s / %s)', c."Id", c."TableName",
                             COALESCE(c."UserFriendlyName", c."TableName")), ', ')
      INTO sudar
    FROM public."Configuration" c
    WHERE c."TypeValues" IS NOT NULL
      AND c."TypeValues"::text[] && ARRAY['college_university', 'medical_school', 'law_schools']::text[]
      -- sam sloj visokih učilišta smije ih imati (ponovno pokretanje skripte)
      AND NOT (c."TableName" = 'POI_fresh'
               AND c."TypeValues"::text[] && ARRAY['university']::text[]);

    IF sudar IS NOT NULL THEN
        RAISE EXCEPTION
            'Vrste koje se dodaju vec vuce drugi sloj: %. Dodavanje bi ih brojalo dvaput i podiglo ocjenu bez ijedne nove ustanove na terenu. Pokreni audit-dvostruko-brojanje.sql pa odluci koji sloj ih zadrzava.', sudar;
    END IF;
END
$dvostruko$;


-- ═══ 1. PROŠIRI VRSTE ══════════════════════════════════════════════════════
-- Sloj se pronalazi po SADRŽAJU (vuče `university` iz `POI_fresh`), ne po
-- zakucanom Id-u — u drugoj instalaciji Id nije isti.

UPDATE public."Configuration"
SET "TypeValues" = ARRAY(
        SELECT DISTINCT v
        FROM unnest(
            "TypeValues"::text[]
            || ARRAY['college_university', 'medical_school', 'law_schools']::text[]
        ) AS v
        ORDER BY v
    )
WHERE "TableName" = 'POI_fresh'
  AND "TypeValues" IS NOT NULL
  AND "TypeValues"::text[] && ARRAY['university', 'college']::text[];


-- ═══ 2. SAMOPROVJERA — PUCA, NE IZVJEŠTAVA ═════════════════════════════════

DO $provjera$
DECLARE
    pogodenih int;
BEGIN
    SELECT count(*) INTO pogodenih
    FROM public."Configuration"
    WHERE "TableName" = 'POI_fresh'
      AND "TypeValues"::text[] @> ARRAY['university', 'college', 'college_university',
                                        'medical_school', 'law_schools']::text[];

    IF pogodenih = 0 THEN
        RAISE EXCEPTION
            'Migracija nije primijenjena: nijedan sloj nad POI_fresh ne vuce college_university. Je li add-config-visoka-ucilista.sql uopce prosao?';
    END IF;
END
$provjera$;


-- ═══ 3. STANJE NAKON IZMJENE ═══════════════════════════════════════════════

SELECT
    c."Id",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS sloj,
    cat."Name"      AS kategorija,
    c."TypeValues"  AS vrste,
    c."ShowToClient" AS vidljiv
FROM public."Configuration" c
LEFT JOIN public."Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."TableName" = 'POI_fresh'
  AND c."TypeValues"::text[] && ARRAY['university', 'college']::text[]
ORDER BY c."Id";

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- KOLIKO SE OČEKUJE DA SE PROMIJENI (pokrenuti ODVOJENO)
-- ═══════════════════════════════════════════════════════════════════════════
--   SELECT fclass, count(*)
--   FROM public."POI_fresh"
--   WHERE lower(fclass) IN ('university','college','college_university',
--                           'medical_school','law_schools')
--   GROUP BY fclass ORDER BY 2 DESC;
--
-- ═══════════════════════════════════════════════════════════════════════════
-- OTVORENO — ISTI NALAZ, DRUGE RAZINE
-- ═══════════════════════════════════════════════════════════════════════════
-- Rječnik je jednako širi i za niže razine, a nijedan sloj ih ne vuče:
--
--     elementary_school  169      preschool           116
--     high_school         94      day_care_preschool   32
--     private_school      10      middle_school         2
--
-- Osnovne i srednje škole te vrtići danas dolaze iz namjenskih tablica
-- (`ElementarySchool`, `High_school`, `Kindergarden`), pa ove vrste nisu
-- nužno rupa — mogu biti isti objekti iz drugog izvora. Prije dodavanja to
-- treba IZMJERITI (koliko ih pada unutar tlocrta ili u krug od 50 m oko
-- postojećih), inače se udvostruče škole i ocjena poraste bez pokrića.
-- Postupak je u `audit-dvostruko-brojanje.sql`.
-- ═══════════════════════════════════════════════════════════════════════════
