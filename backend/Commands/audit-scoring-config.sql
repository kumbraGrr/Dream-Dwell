-- ═══════════════════════════════════════════════════════════════════════════
-- REVIZIJA KONFIGURACIJE OCJENJIVANJA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Pokretanje:
--   psql -h localhost -U postgres -d DreamDwell -f audit-scoring-config.sql
--
-- SAMO ČITA. Nijedan UPDATE, nijedan ALTER. Prijedlozi izmjena su na kraju,
-- zakomentirani, i traže tvoju odluku prije nego ih pokreneš.
--
-- ZAŠTO SQL, A NE API
-- ───────────────────
-- `GET /api/Configuration` vraća `DefaultWeight`, `CountWeight`,
-- `DistanceWeight`, `NoPresentWeight`, `IsNegative`,
-- `NegativeImpactMaxDistanceKm` — ali NE vraća `TopNPois`,
-- `ReferenceAccessibilityA` ni `TotalScoreWeight`. `TopNPois` je najvažniji
-- parametar cijelog ocjenjivanja (v. upit 3), pa preko tog endpointa ne možeš
-- vidjeti ono zbog čega se ocjena i lomi.
--
-- ŠTO ZAPRAVO UTJEČE NA OCJENU
-- ────────────────────────────
-- Provjereno u kodu (`Services/ScienceBasedScoring.cs`,
-- `Services/ScienceScoreCalculator.cs` — to je aktivni put i za kupca i za
-- interni alat):
--
--   TopNPois                     → SaturationCount   ★ glavni utjecaj
--   DistanceDecayFactorKm        → IdealDistanceKm   (do te udaljenosti puni bod)
--   NegativeImpactMaxDistanceKm  → MaxDistanceKm     (iza toga nula) ⚠ v. upit 5
--   TotalScoreWeight ?? DefaultWeight → težina u prosjeku
--   IsNegative                   → obrnuta skala
--
-- NE UTJEČE NIŠTA (aktivni put ih uopće ne čita):
--   CountWeight · DistanceWeight · CountSaturationK
--   ReferenceAccessibilityA · UseAreaScoring · MaxExpectedArea
--   NoPresentWeight  ← v. upit 6, mrtva grana
--
-- Ako si nešto od toga podešavao, nije imalo učinka. Upit 4 pokazuje koliko
-- je takvih ručno postavljenih vrijednosti u bazi.

\pset pager off
\timing off

-- ── 0. Koje kolone uopće postoje ────────────────────────────────────────────
-- Ako neka nedostaje, migracija `add-category-topn-refa.sql` nije pokrenuta i
-- upiti niže će pucati. Pogledaj ovaj ispis prije nego nastaviš.
\echo '=== 0. Kolone tablice Categories ==='
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'Categories'
  AND column_name IN ('TopNPois','ReferenceAccessibilityA','DistanceDecayFactorKm',
                      'NegativeImpactMaxDistanceKm','TotalScoreWeight','DefaultWeight',
                      'NoPresentWeight','IsNegative','SemanticTags','Section')
ORDER BY column_name;


-- ── 1. Stvarni (efektivni) parametri po kategoriji ──────────────────────────
-- NULL u bazi NE znači „bez postavke" nego „uzmi iz tvrdo kodiranog rječnika
-- `FallbackConfig` u ScienceBasedScoring.cs". Zato gledanje samo baze zavarava:
-- većina redaka je vjerojatno NULL, a scoring svejedno radi po nekim brojkama.
-- Ovaj upit pokazuje brojke koje kod DOISTA koristi.
\echo ''
\echo '=== 1. Efektivni parametri (baza + fallback iz koda) ==='

WITH fallback(cat_id, ideal_km, max_km, sat_n, decay_shape, cumulative) AS (
    -- Doslovna kopija FallbackConfig iz Services/ScienceBasedScoring.cs.
    -- Ako se ondje promijeni, promijeni i ovdje — inače revizija laže.
    VALUES
      (19, 0.30, 0.80, 3, 'quadratic',   true ),  -- javni prijevoz
      (24, 0.80, 2.00, 2, 'quadratic',   true ),  -- škole
      (2,  0.40, 1.50, 5, 'quadratic',   false),  -- trgovine
      (5,  0.50, 1.20, 8, 'quadratic',   false),  -- restorani / kafići
      (15, 0.40, 1.00, 3, 'quadratic',   false),  -- parkovi
      (13, 0.80, 3.00, 3, 'exponential', false),  -- zdravstvo
      (16, 2.00, 8.00, 2, 'exponential', false),  -- bolnice / specijalisti
      (17, 1.50, 5.00, 1, 'exponential', false),  -- hitne službe
      (20, 0.50, 2.00, 1, 'quadratic',   false),  -- prirodne opasnosti (neg)
      (27, 0.10, 0.50, 1, 'quadratic',   false),  -- buka (neg)
      (34, 0.20, 0.80, 1, 'quadratic',   false),  -- klizišta (neg)
      (31, 0.50, 2.00, 1, 'exponential', false)   -- zatvori (neg)
),
eff AS (
    SELECT
        c."Id",
        coalesce(nullif(c."UserFriendlyName", ''), c."Name")        AS kategorija,
        c."IsNegative"                                              AS rizik,
        coalesce(c."TotalScoreWeight", c."DefaultWeight")           AS tezina,
        c."TopNPois"                                                AS topn_baza,
        coalesce(c."TopNPois", f.sat_n, 5)                          AS sat_efektivno,
        coalesce(c."DistanceDecayFactorKm", f.ideal_km, 0.80)       AS ideal_km,
        coalesce(c."NegativeImpactMaxDistanceKm", f.max_km, 2.00)   AS max_km,
        coalesce(f.decay_shape, 'quadratic')                        AS krivulja,
        coalesce(f.cumulative, false)                               AS kumulativno,
        (f.cat_id IS NOT NULL)                                      AS ima_fallback
    FROM "Categories" c
    LEFT JOIN fallback f ON f.cat_id = c."Id"
)
SELECT
    "Id", kategorija, rizik, tezina,
    coalesce(topn_baza::text, '(fallback)')  AS "TopNPois",
    sat_efektivno                            AS "zasićenje",
    ideal_km                                 AS "puni bod do (km)",
    max_km                                   AS "nula od (km)",
    krivulja, kumulativno,
    -- Za nekumulativne kategorije: koliko sadržaja UNUTAR idealne udaljenosti
    -- treba za ocjenu 10,0. Formula: score = 1 + 9 * min(n, sat)/sat.
    CASE WHEN rizik THEN '—' ELSE sat_efektivno::text END
                                             AS "sadržaja za 10,0",
    -- Ocjena koju kategorija dobije s TOČNO JEDNIM sadržajem odmah uz adresu.
    CASE WHEN rizik THEN NULL
         ELSE round((1.0 + 9.0 / sat_efektivno)::numeric, 2) END
                                             AS "ocjena za 1 sadržaj"
FROM eff
ORDER BY rizik, "ocjena za 1 sadržaj" NULLS LAST, kategorija;


-- ── 2. Kategorije koje su strukturno osuđene na nisku ocjenu ────────────────
-- Ovo je glavni nalaz. Kvaliteta je UDIO ZASIĆENJA: jedan sadržaj kroz
-- zasićenje 5 daje 1/5 → ocjena 2,8/10, i to bez obzira što je taj sadržaj
-- odmah iza ugla. Kategorija koja je po prirodi rijetka (tržnica, pošta,
-- knjižnica, vatrogasci) nikad neće imati pet primjeraka u susjedstvu.
\echo ''
\echo '=== 2. Rijetke kategorije s previsokim zasićenjem (kandidati za TopNPois = 1-2) ==='

WITH fallback(cat_id, sat_n) AS (
    VALUES (19,3),(24,2),(2,5),(5,8),(15,3),(13,3),(16,2),(17,1),(20,1),(27,1),(34,1),(31,1)
)
SELECT
    c."Id",
    coalesce(nullif(c."UserFriendlyName", ''), c."Name")  AS kategorija,
    coalesce(c."TopNPois", f.sat_n, 5)                    AS "zasićenje",
    round((1.0 + 9.0 / coalesce(c."TopNPois", f.sat_n, 5))::numeric, 2)
                                                          AS "ocjena za 1 sadržaj",
    coalesce(c."TotalScoreWeight", c."DefaultWeight")      AS tezina,
    c."SemanticTags"                                      AS oznake
FROM "Categories" c
LEFT JOIN fallback f ON f.cat_id = c."Id"
WHERE c."IsNegative" = false
  AND coalesce(c."TopNPois", f.sat_n, 5) >= 3
ORDER BY coalesce(c."TotalScoreWeight", c."DefaultWeight") DESC,
         coalesce(c."TopNPois", f.sat_n, 5) DESC;


-- ── 3. Koliko koja kategorija POVLAČI ukupnu ocjenu ─────────────────────────
-- Težina je relativna: kategorija s težinom 10 nosi dvostruko više od one s 5.
-- Kategorija s velikom težinom I visokim zasićenjem je najgori spoj — jamčeno
-- niska ocjena, jako ponderirana.
\echo ''
\echo '=== 3. Težine — udio u ponderiranom prosjeku ==='

WITH fallback(cat_id, sat_n) AS (
    VALUES (19,3),(24,2),(2,5),(5,8),(15,3),(13,3),(16,2),(17,1),(20,1),(27,1),(34,1),(31,1)
),
w AS (
    SELECT
        c."Id",
        coalesce(nullif(c."UserFriendlyName", ''), c."Name") AS kategorija,
        c."IsNegative"                                       AS rizik,
        greatest(0.1, abs(coalesce(c."TotalScoreWeight", c."DefaultWeight", 1.0))) AS w,
        coalesce(c."TopNPois", f.sat_n, 5)                   AS sat
    FROM "Categories" c
    LEFT JOIN fallback f ON f.cat_id = c."Id"
)
SELECT
    kategorija, rizik, w AS tezina, sat AS "zasićenje",
    round((100.0 * w / sum(w) OVER ())::numeric, 1) AS "udio %",
    CASE
      WHEN NOT rizik AND sat >= 5 AND w >= (SELECT avg(w) FROM w)
        THEN '⚠ velika težina + visoko zasićenje'
      ELSE ''
    END AS napomena
FROM w
ORDER BY w DESC, kategorija;


-- ── 4. Postavke koje NEMAJU nikakav učinak ──────────────────────────────────
-- Aktivni scorer (ScienceBasedScoring) ove kolone uopće ne čita. Ako u njima
-- ima ručno unesenih vrijednosti, netko je podešavao nešto što ne radi.
-- `ReferenceAccessibilityA` čita samo stariji `ScoreController`.
\echo ''
\echo '=== 4. Podešene vrijednosti bez učinka ==='

SELECT
    coalesce(nullif("UserFriendlyName", ''), "Name") AS kategorija,
    "CountWeight", "DistanceWeight", "CountSaturationK",
    "ReferenceAccessibilityA", "UseAreaScoring", "MaxExpectedArea"
FROM "Categories"
WHERE "CountWeight" <> 0
   OR "DistanceWeight" <> 0
   OR "CountSaturationK" IS NOT NULL
   OR "ReferenceAccessibilityA" IS NOT NULL
   OR "UseAreaScoring" = true
   OR "MaxExpectedArea" IS NOT NULL
ORDER BY kategorija;


-- ── 5. ZAMKA: NegativeImpactMaxDistanceKm se čita i za POZITIVNE kategorije ─
-- Kolona je dokumentirana kao „samo za IsNegative", ali `ResolveParams` je
-- čita za SVE kategorije kao MaxDistanceKm — udaljenost iza koje sadržaj
-- vrijedi nula. Postaviš li je na pozitivnoj kategoriji misleći da ne radi
-- ništa, tiho si promijenio doseg te kategorije.
\echo ''
\echo '=== 5. Pozitivne kategorije s postavljenim NegativeImpactMaxDistanceKm ==='

SELECT
    "Id",
    coalesce(nullif("UserFriendlyName", ''), "Name") AS kategorija,
    "NegativeImpactMaxDistanceKm" AS "postavljeno (km)",
    "DistanceDecayFactorKm"       AS "puni bod do (km)",
    '⚠ ovo je stvarni doseg kategorije, ne postavka za rizik' AS napomena
FROM "Categories"
WHERE "IsNegative" = false
  AND "NegativeImpactMaxDistanceKm" IS NOT NULL
ORDER BY kategorija;


-- ── 6. NoPresentWeight — postavljen, ali mrtav ──────────────────────────────
-- Grana koja bi kaznila odsutnost postoji i kalibrirana je, ali filtar
-- `categoriesToScore` odbaci kategoriju bez sadržaja prije nego se pozove.
-- Detalji: PLAN-ocjena-odsutnih-kategorija.md
\echo ''
\echo '=== 6. NoPresentWeight (trenutno bez učinka) ==='

SELECT
    coalesce(nullif("UserFriendlyName", ''), "Name") AS kategorija,
    "NoPresentWeight",
    round((greatest(0.03, 0.40 - 0.25 * least(1.5, greatest(0.0, "NoPresentWeight"))) * 9 + 1)::numeric, 2)
        AS "ocjena KOJU BI dala da grana radi"
FROM "Categories"
WHERE "IsNegative" = false AND "NoPresentWeight" > 0
ORDER BY "NoPresentWeight" DESC;


-- ── 7. Kategorije bez semantičkih oznaka ────────────────────────────────────
-- Bez oznake kategorija NIKAD ne može biti naslovna rečenica verdikta
-- („Najizrazitija strana je …") — v. HEADLINE_SEMANTIC_TAGS u
-- utils/reportConclusion.js. To je namjerno, ali tihi gubitak za stare retke.
\echo ''
\echo '=== 7. Kategorije bez semantičkih oznaka ==='

SELECT "Id", coalesce(nullif("UserFriendlyName", ''), "Name") AS kategorija,
       "Section", "IsNegative"
FROM "Categories"
WHERE "SemanticTags" IS NULL OR array_length("SemanticTags", 1) IS NULL
ORDER BY kategorija;


-- ═══════════════════════════════════════════════════════════════════════════
-- PRIJEDLOG IZMJENA — NE POKREĆE SE SAMO OD SEBE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Prije nego išta odkomentiraš, PRIVATI SI TRI ADRESE i zapiši im ukupnu
-- ocjenu. Bez brojke prije, ne možeš znati je li izmjena pomogla — a svaka
-- od ovih izmjena pomiče SVE ocjene, ne samo one problematične.
--
-- ── Izmjena 1: zasićenje za rijetke kategorije ─────────────────────────────
-- Najveći učinak i najmanji rizik. Kategorija koja je po prirodi rijetka ne
-- smije tražiti pet primjeraka za punu ocjenu.
--
--   1 sadržaj uz zasićenje 5  → ocjena 2,80
--   1 sadržaj uz zasićenje 2  → ocjena 5,50
--   1 sadržaj uz zasićenje 1  → ocjena 10,00
--
-- Zasićenje 1 znači „jedan je dovoljan" — točno za poštu, tržnicu, knjižnicu,
-- vatrogasce. Zasićenje 2 za bolnice i ljekarne (jedna je dobro, dvije bolje).
-- NE diraj trgovine (5) i kafiće (8): ondje gustoća doista jest kvaliteta.
--
-- Uskladi imena s onim što vidiš u upitu 2 prije pokretanja:
--
-- UPDATE "Categories" SET "TopNPois" = 1
--  WHERE coalesce(nullif("UserFriendlyName",''), "Name") IN (
--        'Tržnice', 'Pošte', 'Knjižnica', 'Praonica rublja', 'Hitne službe');
--
-- UPDATE "Categories" SET "TopNPois" = 2
--  WHERE coalesce(nullif("UserFriendlyName",''), "Name") IN (
--        'Bolnice', 'Ljekarne', 'Vrtići');
--
-- ── Izmjena 2: idealna udaljenost prema stvarnom hodu ───────────────────────
-- `DistanceDecayFactorKm` je udaljenost do koje sadržaj vrijedi PUNI bod.
-- Zadano 0,80 km je za mnoge kategorije predaleko — pošta na 800 m nije
-- „odmah tu". 400 m je oko 5 minuta hoda i standardna granica u literaturi.
--
-- UPDATE "Categories" SET "DistanceDecayFactorKm" = 0.40
--  WHERE "IsNegative" = false
--    AND "DistanceDecayFactorKm" IS NULL
--    AND coalesce(nullif("UserFriendlyName",''), "Name") IN (
--        'Tržnice', 'Pošte', 'Ljekarne', 'Vrtići');
--
-- ── Izmjena 3: NE diraj težine dok ne riješiš odsutnost ────────────────────
-- Podizanje `TotalScoreWeight` kategoriji koja često nedostaje NEMA učinka:
-- kategorija bez sadržaja uopće ne ulazi u prosjek, pa joj težina ne postoji.
-- Prvo `PLAN-ocjena-odsutnih-kategorija.md`, pa tek onda težine.
--
-- ── Provjera nakon izmjene ─────────────────────────────────────────────────
-- Pokreni upit 1 ponovno i usporedi stupac „ocjena za 1 sadržaj".
-- Pa pokreni analizu na iste tri adrese i usporedi ukupne ocjene.
-- Ako se neka ocjena pomakla za više od 1,5 boda, stani i pogledaj zašto.
