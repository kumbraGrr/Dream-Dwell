-- ═══════════════════════════════════════════════════════════════════════════
-- KONAČNO STANJE KONFIGURACIJE OCJENJIVANJA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Ova datoteka zamjenjuje SVE prethodne:
--   ⛔ restructure-categories.sql   — pogrešan pristup, ne pokreći
--   ⚠  tune-scoring-config.sql      — sadržano ovdje
--   ⚠  rebalance-weights.sql        — sadržano ovdje
--
-- ZAŠTO
-- ─────
-- Dijagnoza iz tvog zadnjeg ispisa: `rebalance-weights.sql` je bio potvrđen, a
-- zatim je preko njega pokrenut `restructure-categories.sql`. Rezultat je
-- miješano stanje — težine za Parkove, Zdravstvo, Javne usluge i Kulturu
-- vraćene su na restructure vrijednosti, a pet kategorija sa STVARNIM
-- sadržajem ostalo je isključeno iz ocjene:
--
--     Zdravstvene ustanove · Rekreacijski sadržaji · Sport i rekreacija
--     Kulturna i povijesna mjesta · Zajednica i socijalne usluge
--
-- To je moja krivnja — dao sam dvije datoteke koje se preklapaju, pa je
-- redoslijed pokretanja postao bitan. Ova ne ovisi o redoslijedu.
--
-- IDEMPOTENTNA JE: svaka vrijednost se postavlja APSOLUTNO, ne u odnosu na
-- zatečeno. Pokreni je koliko god puta hoćeš, rezultat je isti. Nije važno
-- što je dosad pokrenuto ni kojim redom.
--
-- Završava s `ROLLBACK`. Zamijeni s `COMMIT` kad ti ispis odgovara.

\pset pager off


-- ═══ PRIJE ═════════════════════════════════════════════════════════════════
\echo '═══ ZATEČENO STANJE ═══'

SELECT c."Id",
       c."UserFriendlyName"                                AS kategorija,
       coalesce(c."TotalScoreWeight", c."DefaultWeight")    AS tezina,
       coalesce(c."TopNPois"::text, '(fallback)')           AS "TopNPois",
       count(k.*) FILTER (WHERE k."IncludeInTotals")        AS "uklj. konfig.",
       count(k.*)                                           AS "sve konfig."
FROM "Categories" c
LEFT JOIN "Configuration" k ON k."CategoryId" = c."Id"
WHERE c."Id" IN (1,2,4,6,9,12,13,15,16,18,19,20,22,25,26,30,31,32,33)
   OR c."UserFriendlyName" = 'Tržnice'
GROUP BY c."Id", c."UserFriendlyName", c."TotalScoreWeight", c."DefaultWeight", c."TopNPois"
ORDER BY c."Id";


BEGIN;

-- ═══ 1. TEŽINE ════════════════════════════════════════════════════════════
-- Cilj: nijedna tema ne nosi bitno više od javnog prijevoza (9), koji je za
-- svakodnevni život najvažniji. SVE kategorije ostaju u ocjeni.
--
--   rekreacija+parkovi  18,0 → 9,0     zdravlje  12,0 → 9,0
--   kultura              5,0 → 3,5     javne      5,0 → 3,5

UPDATE "Categories" SET "TotalScoreWeight" = 5   WHERE "Id" = 15;  -- Parkovi
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 9;   -- Rekreacijski sadržaji
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 26;  -- Sport i rekreacija
UPDATE "Categories" SET "TotalScoreWeight" = 6   WHERE "Id" = 13;  -- Zdravstvo
UPDATE "Categories" SET "TotalScoreWeight" = 3   WHERE "Id" = 16;  -- Zdravstvene ustanove
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 4;   -- Javne usluge
UPDATE "Categories" SET "TotalScoreWeight" = 1.5 WHERE "Id" = 6;   -- Zajednica i socijalne
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 12;  -- Kultura i umjetnost
UPDATE "Categories" SET "TotalScoreWeight" = 1.5 WHERE "Id" = 1;   -- Kulturna i povijesna


-- ═══ 2. VRATI SADRŽAJ U OCJENU ════════════════════════════════════════════
-- Poništava pogrešna isključivanja iz `restructure-categories.sql`.
--
-- Te kategorije filtriraju SVOJE `fclass` vrijednosti iz `POI_fresh` — park
-- nije igralište nije sportski teren, dom zdravlja nije bolnica. Isključene,
-- njihovi se objekti gube iz ocjene i nitko ih ne naslijedi. Uz to kategorija
-- ostaje ocijenjena a `countInTotals` padne na 0, pa kupcu piše
-- „Sport i rekreacija · 0 sadržaja · 7,5/10".
UPDATE "Configuration" SET "IncludeInTotals" = true
 WHERE "CategoryId" IN (9, 26, 16, 6, 1, 18, 25);


-- ═══ 3. IZ OCJENE IZLAZE SAMO SLOJEVI KOJI NISU SADRŽAJ ═══════════════════
-- Granice naselja i površine park-šuma. Imaju težinu 0, ali
-- `Math.Max(0.1, |w|)` ih svejedno pušta u prosjek s 0,1 — težina ih ne
-- izbacuje, samo `IncludeInTotals`.
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" IN (32, 33);


-- ═══ 4. ZASIĆENJE (TopNPois) ══════════════════════════════════════════════
-- Ocjena s jednim sadržajem je 1 + 9/zasićenje:
--   zasićenje 5 → 2,80    3 → 4,00    2 → 5,50    1 → 10,00

-- Javni prijevoz: kumulativna krivulja, težina 9 (najviša). Traži PET
-- stajališta unutar 800 m; kalibrirani fallback je 3 (UITP 2014).
UPDATE "Categories" SET "TopNPois" = 3    WHERE "Id" = 19;

-- Parkovi: fallback 3 (WHO: zelenilo dosežno u 300–500 m). NULL vraća njega.
UPDATE "Categories" SET "TopNPois" = NULL WHERE "Id" = 15;

-- Kategorije kojih u susjedstvu nikad nema pet.
UPDATE "Categories" SET "TopNPois" = 2    WHERE "Id" IN (3, 4, 6, 8, 11, 21, 22);
UPDATE "Categories" SET "TopNPois" = 3    WHERE "Id" IN (1, 12, 14);


-- ═══ 5. POKVAREN PAD S UDALJENOŠĆU ════════════════════════════════════════
-- Kad je `ideal >= max`, `QuadraticDecay` nikad ne dođe do računanja pada:
--
--     if (distKm <= idealKm) return 1.0;   // ← uvijek prvo
--     if (distKm >= maxKm)   return 0.0;
--
-- Rezultat je stepenica: park na 990 m vrijedi koliko i park preko puta.
-- `NULL` vraća kalibrirane vrijednosti iz koda.
UPDATE "Categories" SET "DistanceDecayFactorKm" = NULL
 WHERE "Id" IN (15, 4, 23, 11, 25, 31);


-- ═══ 6. RIZICI: PUNA SNAGA NA PREVELIKOM POLUMJERU ════════════════════════
-- Kod rizika `DistanceDecayFactorKm` znači OBRNUTO nego kod pozitivnih:
-- „do ove udaljenosti djeluje PUNOM snagom". Unutar tog polumjera nema
-- nikakve gradacije.
--
-- Izmjereno: odlagalište otpada na 1,4 km zaključava ukupnu ocjenu na 5,46
-- jer mu je puna snaga postavljena na 1,5 km.
UPDATE "Categories" SET "DistanceDecayFactorKm" = 0.3 WHERE "Id" = 30;  -- otpad
UPDATE "Categories" SET "DistanceDecayFactorKm" = 0.2 WHERE "Id" = 20;  -- prirodne opasnosti


-- ═══ 7. POGREŠNE SEMANTIČKE OZNAKE ════════════════════════════════════════
-- Id 18 „Parking, benzinske postaje i EV punionice" nosi `{green,
-- walkability-parks}`. S tim oznakama kategorija smije postati NASLOVNA
-- rečenica verdikta („Najizrazitija strana je parking…") i ulazi u „zelenilo"
-- pri odabiru publike.
UPDATE "Categories" SET "SemanticTags" = NULL WHERE "Id" = 18;


-- ═══ 8. PONIŠTI PREURANJENA PREIMENOVANJA ═════════════════════════════════
-- Nazivi su promijenjeni u očekivanju razdvajanja koje se nije dogodilo.
-- Dok kategorija 22 još sadrži tržnice, naziv „Komercijalni prostori" je
-- neistinit.
UPDATE "Categories" SET "UserFriendlyName" = 'Dućani i komercijalne građevine'
 WHERE "Id" = 2  AND "UserFriendlyName" <> 'Dućani i komercijalne građevine';
UPDATE "Categories" SET "UserFriendlyName" = 'Tržnice i komercijalna mjesta',
                        "TotalScoreWeight" = 3
 WHERE "Id" = 22 AND "UserFriendlyName" <> 'Tržnice i komercijalna mjesta';


-- ═══ 9. UKLONI SIROČE „Tržnice" ═══════════════════════════════════════════
-- Kategorija koju je stvorio `restructure-categories.sql`, bez ijedne
-- konfiguracije. Ne radi ništa, a ostaje zamka: pojavi se u popisima, nikad
-- ništa ne vrati, i sljedeći čitatelj ne zna je li zaboravljena ili namjerna.
--
-- Briše se SAMO ako doista nema konfiguraciju — uvjet je u `WHERE`, pa je
-- bezopasno i ako si u međuvremenu prebacio slojeve na nju.
DELETE FROM "Categories" c
 WHERE c."UserFriendlyName" = 'Tržnice'
   AND c."Id" <> 22
   AND NOT EXISTS (SELECT 1 FROM "Configuration" k WHERE k."CategoryId" = c."Id");


-- ═══ PROVJERA ═════════════════════════════════════════════════════════════
\echo ''
\echo '═══ NAKON IZMJENE ═══'

WITH fb(cat_id, sat_n, ideal, maxkm) AS (
    VALUES (19,3,0.30,0.80),(24,2,0.80,2.00),(2,5,0.40,1.50),(5,8,0.50,1.20),
           (15,3,0.40,1.00),(13,3,0.80,3.00),(16,2,2.00,8.00),(17,1,1.50,5.00),
           (20,1,0.50,2.00),(27,1,0.10,0.50),(34,1,0.20,0.80),(31,1,0.50,2.00)
),
w AS (
  SELECT c."Id", c."UserFriendlyName" AS kategorija, c."IsNegative" AS rizik,
         greatest(0.1, abs(coalesce(c."TotalScoreWeight", c."DefaultWeight", 1.0))) AS tez,
         coalesce(c."TopNPois", f.sat_n, 5) AS sat,
         coalesce(c."DistanceDecayFactorKm", f.ideal, 0.80)       AS ideal,
         coalesce(c."NegativeImpactMaxDistanceKm", f.maxkm, 2.00) AS maxkm,
         count(k.*) AS konf, count(k.*) FILTER (WHERE k."IncludeInTotals") AS ukl
  FROM "Categories" c
  LEFT JOIN fb f ON f.cat_id = c."Id"
  LEFT JOIN "Configuration" k ON k."CategoryId" = c."Id"
  GROUP BY c."Id", c."UserFriendlyName", c."IsNegative", c."TotalScoreWeight",
           c."DefaultWeight", c."TopNPois", c."DistanceDecayFactorKm",
           c."NegativeImpactMaxDistanceKm", f.sat_n, f.ideal, f.maxkm
),
s AS (SELECT *, CASE WHEN konf = 0 THEN 'nema konfiguraciju'
                     WHEN ukl  = 0 THEN 'izvan ocjene'
                     ELSE '' END AS status FROM w)
SELECT kategorija, rizik, tez AS tezina,
       CASE WHEN status = '' THEN
         round((100.0*tez / sum(tez) FILTER (WHERE status='') OVER ())::numeric,1) END AS "udio %",
       sat AS "zasićenje",
       CASE WHEN rizik THEN NULL ELSE round((1.0 + 9.0/sat)::numeric,2) END AS "ocjena za 1",
       CASE WHEN NOT rizik AND ideal >= maxkm THEN '⚠ stepenica' ELSE '' END AS pad,
       status
FROM s
ORDER BY (status = ''), tez DESC, kategorija;

\echo ''
\echo 'MORA vrijediti:'
\echo '  • stupac „pad" prazan za sve'
\echo '  • u „izvan ocjene" SAMO Administrativne jedinice, Nacionalni parkovi'
\echo '    i informativni slojevi (Planiranje, Prostorni planovi, Razno)'
\echo '  • nijedan redak „nema konfiguraciju"'
\echo ''

ROLLBACK;   -- ⚠ zamijeni s COMMIT; kad ti ispis odgovara
