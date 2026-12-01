-- ═══════════════════════════════════════════════════════════════════════════
-- ZASIĆENJE (TopNPois) ZA RIJETKE KATEGORIJE — bez pogađanja imena
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ZAŠTO OVA DATOTEKA POSTOJI
-- ──────────────────────────
-- U `audit-scoring-config.sql` sam prijedloge izmjena napisao kao
-- `WHERE ... IN ('Tržnice', 'Pošte', ...)`. Ta imena sam pročitao s ekrana, a
-- na ekranu se prikazuje `UserFriendlyName` ILI naziv konfiguracije — što nije
-- nužno ono što piše u `Categories`. Rezultat: `UPDATE 0` na svemu.
--
-- Ovdje se ništa ne pogađa. Redoslijed je: VIDI → PROVJERI ŠTO BI SE POGODILO
-- → TEK ONDA MIJENJAJ, i to po `Id`, koji je jednoznačan.
--
-- Pokretanje po koracima (ne cijelu datoteku odjednom):
--   psql -h localhost -U postgres -d DreamDwell
--   \i backend/Commands/fix-scoring-saturation.sql
--
-- Koraci 1 i 2 SAMO ČITAJU. Korak 3 je zakomentiran.

\pset pager off

-- ═══ KORAK 1 ═══════════════════════════════════════════════════════════════
-- Sve kategorije, obje kolone naziva, i ocjena koju kategorija dobije s jednim
-- jedinim sadržajem. Ovdje vidiš STVARNE nizove u svojoj bazi.
--
-- Stupac „ocjena za 1 sadržaj" je cijela poanta: to je najbolje što kategorija
-- može dobiti ako u susjedstvu postoji točno jedan takav objekt.
\echo ''
\echo '═══ KORAK 1: što stvarno piše u bazi ═══'

WITH fallback(cat_id, sat_n) AS (
    VALUES (19,3),(24,2),(2,5),(5,8),(15,3),(13,3),(16,2),(17,1),(20,1),(27,1),(34,1),(31,1)
)
SELECT
    c."Id",
    c."Name"                                   AS "Name (u bazi)",
    coalesce(c."UserFriendlyName", '∅')        AS "UserFriendlyName",
    c."IsNegative"                             AS rizik,
    coalesce(c."TopNPois"::text, '(fallback)') AS "TopNPois",
    coalesce(c."TopNPois", f.sat_n, 5)         AS "zasićenje",
    CASE WHEN c."IsNegative" THEN NULL
         ELSE round((1.0 + 9.0 / coalesce(c."TopNPois", f.sat_n, 5))::numeric, 2)
    END                                        AS "ocjena za 1 sadržaj"
FROM "Categories" c
LEFT JOIN fallback f ON f.cat_id = c."Id"
ORDER BY c."IsNegative", "ocjena za 1 sadržaj" NULLS LAST, c."Id";


-- ═══ KORAK 2 ═══════════════════════════════════════════════════════════════
-- Prijedlog po ZNAČENJU, ne po točnom nazivu.
--
-- Traži se po oba stupca naziva, neosjetljivo na velika/mala slova i na
-- dijakritike (č/ć/š/ž/đ se prevode ručno — `unaccent` nije nužno instaliran).
-- Pokriveni su i hrvatski i engleski oblici, jer dio redaka ima engleski
-- `Name` i prazan `UserFriendlyName` — upravo zbog toga je stari upit promašio.
--
-- ⚠ OVO NIŠTA NE MIJENJA. Samo pokazuje što bi se promijenilo i u što.
\echo ''
\echo '═══ KORAK 2: što bi se promijenilo (bez izmjene) ═══'

WITH fallback(cat_id, sat_n) AS (
    VALUES (19,3),(24,2),(2,5),(5,8),(15,3),(13,3),(16,2),(17,1),(20,1),(27,1),(34,1),(31,1)
),
norm AS (
    SELECT
        c."Id",
        c."Name",
        c."UserFriendlyName",
        c."IsNegative",
        coalesce(c."TopNPois", f.sat_n, 5) AS sat_sada,
        lower(translate(
            coalesce(c."Name",'') || ' ' || coalesce(c."UserFriendlyName",''),
            'čćšžđČĆŠŽĐ', 'ccszdCCSZD')) AS pojam
    FROM "Categories" c
    LEFT JOIN fallback f ON f.cat_id = c."Id"
),
prijedlog AS (
    SELECT *,
        CASE
          -- ⚠ REDOSLIJED JE DIO LOGIKE, ne kozmetika.
          -- „Vatrogasna postaja" mora se uhvatiti PRIJE zaštite od „postaja",
          -- inače ispadne kroz nju.
          WHEN pojam ~ '\m(vatrogas\w*|fire|hitn\w*|emergency)\M'            THEN 1
          -- ZAŠTITA: stajališta prijevoza NE smiju pasti pod „pošta".
          -- Bez ovoga „Autobusne postaje" pogodi uzorak `posta` i dobije
          -- zasićenje 1 — jedno stajalište tada daje javnom prijevozu 10/10.
          -- (Provjereno: stara verzija je to i radila.)
          WHEN pojam ~ '\m(postaj\w*|stanic\w*|stajalis\w*|stop|stops)\M'  THEN NULL
          -- „jedan je dovoljan" — objekt kojeg u susjedstvu nikad nema pet
          WHEN pojam ~ '\m(trznic\w*|market ?place\w*|sajam|sajmov\w*)\M'   THEN 1
          WHEN pojam ~ '\m(post[aei]|postu|postansk\w*|posto\w*|post|mail)\M'  THEN 1
          WHEN pojam ~ '\m(knjizni\w*|librar\w*)\M'                          THEN 1
          WHEN pojam ~ '\m(praonic\w*|laundr\w*)\M'                          THEN 1
          WHEN pojam ~ '\m(groblj\w*|cemeter\w*)\M'                          THEN 1
          -- „jedan je dobro, dva bolje"
          WHEN pojam ~ '\m(bolnic\w*|hospital\w*|klinik\w*|clinic\w*)\M' THEN 2
          WHEN pojam ~ '\m(ljekarn\w*|pharmac\w*|apotek\w*)\M'             THEN 2
          WHEN pojam ~ '\m(vrtic\w*|kindergarten\w*|nurser\w*|jaslic\w*)\M' THEN 2
          -- `banka|banke|bankomat`, NE goli `bank` — inače „Riverbank" pogodi.
          WHEN pojam ~ '\m(banka|banke|bankomat\w*|atm)\M'                    THEN 2
          WHEN pojam ~ '\m(muzej\w*|museum\w*|kazalis\w*|theatre|theater)\M' THEN 2
          ELSE NULL
        END AS sat_predlozeno
    FROM norm
)
SELECT
    "Id",
    "Name",
    coalesce("UserFriendlyName", '∅')                             AS "UserFriendlyName",
    sat_sada                                                      AS "zasićenje sada",
    sat_predlozeno                                                AS "predloženo",
    round((1.0 + 9.0 / sat_sada)::numeric, 2)                     AS "ocjena za 1 sada",
    round((1.0 + 9.0 / sat_predlozeno)::numeric, 2)               AS "ocjena za 1 poslije"
FROM prijedlog
WHERE sat_predlozeno IS NOT NULL
  AND "IsNegative" = false
  AND sat_predlozeno <> sat_sada
ORDER BY "Id";

\echo ''
\echo 'Ako je gornja tablica PRAZNA, nijedan uzorak ne pogađa tvoje nazive.'
\echo 'Tada uzmi Id-jeve iz koraka 1 i upiši ih ručno u koraku 3.'


-- ═══ KORAK 3 ═══════════════════════════════════════════════════════════════
-- Izmjena. Zakomentirana. Odkomentiraj TEK kad si u koraku 2 vidio točno one
-- retke koje želiš promijeniti.
--
-- Ide po `Id`, ne po nazivu — Id se ne mijenja i ne ovisi o pravopisu.
--
-- ⚠ PRIJE POKRETANJA zapiši ukupnu ocjenu za tri stvarne adrese. Ova izmjena
--   podiže ocjene, i bez brojke prije ne možeš razlikovati popravak od
--   napuhavanja.

-- BEGIN;
--
-- -- Zamijeni popis Id-jeva onim iz koraka 2. Primjer:
-- UPDATE "Categories" SET "TopNPois" = 1 WHERE "Id" IN (/* 7, 21, 41, 42 */);
-- UPDATE "Categories" SET "TopNPois" = 2 WHERE "Id" IN (/* 16, 43, 44 */);
--
-- -- Provjera prije potvrde: mora vratiti točno one retke koje si htio.
-- SELECT "Id", "Name", coalesce("UserFriendlyName",'∅') AS ufn, "TopNPois"
-- FROM "Categories" WHERE "Id" IN (/* isti popis */) ORDER BY "Id";
--
-- COMMIT;   -- ili ROLLBACK; ako popis nije onaj koji si očekivao


-- ═══ ŠTO NE DIRATI ═════════════════════════════════════════════════════════
-- Trgovine (zasićenje 5) i restorani/kafići (8) OSTAJU kakvi jesu. Ondje
-- gustoća doista jest kvaliteta: pet trgovina u krugu je bolja lokacija od
-- jedne, i zasićenje to ispravno mjeri. Spuštanje na 1 dalo bi desetku svakoj
-- adresi koja ima jedan dućan — to nije bolji scoring nego mrtav scoring.
--
-- Javni prijevoz (3) i škole (2) rade po `cumulative` krivulji, gdje zasićenje
-- znači „koliko stajališta/škola treba za punu ocjenu". Trojka je ondje
-- razumna i mijenja se samo uz razlog.
--
--
-- ═══ ČIME SU UZORCI PROVJERENI ═════════════════════════════════════════════
-- Uzorci iz koraka 2 pokrenuti su nad namjerno zamkastim nazivima. Ovi se
-- MORAJU uhvatiti:
--
--   Tržnice · Pošte · Library (bez UserFriendlyName) · Laundry (prazan UFN)
--   Ljekarne · Vrtići · Vatrogasna postaja · Bankomati
--
-- a ovi NE SMIJU, i svaki od njih je stara verzija pogrešno hvatala:
--
--   Autobusne postaje   → uzorak `posta`  (jedno stajalište = 10/10 prijevozu)
--   Tramvajska postaja  → uzorak `posta`
--   Kompostana          → uzorak `posta`
--   Obala rijeke        → engleski Name „Riverbank" pogađao goli `bank`
--   Supermarketi        → uzorak `market`
--   Policijska područja → uzorak `police` (poligon, ne POI — izbačen posve)
--
-- Ako dodaješ uzorak, dodaj i zamku uz njega i pokreni korak 2 prije nego
-- išta upišeš. Uzorak bez protuprimjera je pogađanje s više koraka.
