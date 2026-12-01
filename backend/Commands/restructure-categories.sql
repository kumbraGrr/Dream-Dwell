-- ╔═════════════════════════════════════════════════════════════════════════╗
-- ║  ⛔ NE POKREĆI — ZAMIJENJENO S `rebalance-weights.sql`                   ║
-- ╚═════════════════════════════════════════════════════════════════════════╝
--
-- Ova datoteka „spaja dvojnike" tako da im postavi
-- `Configuration.IncludeInTotals = false`, uz pretpostavku da preživjela
-- kategorija preuzme njihov sadržaj. NE PREUZIMA.
--
-- Petnaest kategorija dijeli `POI_fresh` i svaka filtrira SVOJE `fclass`
-- vrijednosti: park ≠ igralište ≠ sportski teren; dom zdravlja ≠ bolnica.
-- Isključivanjem se ti objekti gube iz ocjene i nitko ih ne naslijedi.
--
-- Uz to, `IncludeInTotals = false` ostavlja kategoriju ocijenjenom, a
-- `countInTotals` na nuli — kupcu bi pisalo „Sport i rekreacija · 0 sadržaja ·
-- 7,5/10".
--
-- Nalaz o raspodjeli težine ostaje točan; ispravak je SNIŽAVANJE TEŽINA, i on
-- je u `rebalance-weights.sql`. Datoteka se čuva samo kao zapis pogrešnog
-- pristupa.

-- ═══════════════════════════════════════════════════════════════════════════
-- SPAJANJE DVOJNIKA I RAZDVAJANJE MIJEŠANIH KATEGORIJA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Prati `PRIJEDLOG-kategorije.md`. Pokreni TEK nakon `tune-scoring-config.sql`.
--
-- ⚠ ISPRAVAK: raniji „korak 0" ovdje tvrdio je da tablica koju čita više
--   kategorija znači dvostruko brojanje. **To je netočno** i maknuto je.
--   Provjereno na tvojim podacima: `POI_fresh` čita 15 kategorija, a to je
--   namjerna arhitektura — jedna generička OSM tablica, svaka kategorija iz
--   nje filtrira svoje retke po `TypeColumn`/`TypeValues`.
--
--   Stvarni rizik na dijeljenoj tablici je konfiguracija BEZ filtra (vraća
--   cijelu tablicu) i ista `fclass` vrijednost u dvije kategorije. Za to
--   služi `audit-shared-tables.sql` — **pokreni njega prije ovoga.**
--
-- Sve je u transakciji koja završava s `ROLLBACK`. Zamijeni ga s `COMMIT` tek
-- kad ti provjera na kraju odgovara.
--
-- ZAŠTO SE NE BRIŠE NIJEDNA KATEGORIJA
-- ────────────────────────────────────
-- Brisanje kategorije znači premještanje njezinih konfiguracija na drugu
-- (`Configuration.CategoryId`), a to je nepovratno i lomi postojeće snimke
-- izvještaja koje se pozivaju na `categoryId`. Umjesto toga se dvojniku
-- **isključuje doprinos ocjeni**, a ostaje na ekranu. Povratno je jednim
-- `UPDATE`-om.
--
-- ⚠ Težina 0 NIJE dovoljna: `ComputeTotalScore` radi
-- `Math.Max(0.1, Math.Abs(weight))`, pa kategorija s težinom 0 i dalje ulazi
-- u prosjek s težinom 0,1. Jedino `Configuration.IncludeInTotals = false`
-- doista izbacuje kategoriju iz zbroja.
--
-- ⚠ I DALJE VRIJEDI OPREZ OKO SPAJANJA: budući da 15 kategorija dijeli
--   `POI_fresh`, „dvojnici" iz `PRIJEDLOG-kategorije.md` vjerojatno NE broje
--   iste objekte nego različite `fclass` vrijednosti iz iste tablice. Tada
--   spajanje nije ispravak nego odluka o raspodjeli težine — legitimna, ali
--   donesi je svjesno, na temelju ispisa iz `audit-shared-tables.sql`.

\pset pager off

BEGIN;

-- ═══ KORAK 1: spoji dvojnike ═══════════════════════════════════════════════
--
-- Preživjeli nosi zbirnu težinu; ostali prestaju ulaziti u ocjenu, ali ostaju
-- vidljivi u izvještaju.

-- ── Rekreacija i zelenilo: 18,0 → 8,0 ──────────────────────────────────────
-- Danas 14,9 % ukupne težine kroz tri kategorije — dvostruko više od javnog
-- prijevoza. Parkovi ostaju nositelj (imaju oznake `green, walkability-parks`).
UPDATE "Categories" SET "TotalScoreWeight" = 8 WHERE "Id" = 15;   -- Parkovi
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" IN (9, 26);   -- Rekreacijski sadržaji, Sport i rekreacija

-- ── Zdravstvo: 12,0 → 8,0 ──────────────────────────────────────────────────
-- Id 13 ostaje nositelj (veća težina, oznaka `walkability-health`).
UPDATE "Categories" SET "TotalScoreWeight" = 8 WHERE "Id" = 13;   -- Zdravstvo
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" = 16;         -- Zdravstvene ustanove

-- ── Javne i socijalne usluge: 5,0 → 3,0 ────────────────────────────────────
-- Ovo je i uzrok „Javni sadržaji" dvaput na kupčevom ekranu.
UPDATE "Categories" SET "TotalScoreWeight" = 3 WHERE "Id" = 4;    -- Javne usluge
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" = 6;          -- Zajednica i socijalne usluge

-- ── Kultura: 5,0 → 3,0 ─────────────────────────────────────────────────────
UPDATE "Categories" SET "TotalScoreWeight" = 3 WHERE "Id" = 12;   -- Kultura i umjetnost
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" = 1;          -- Kulturna i povijesna mjesta

-- ── Benzinske postaje / parking ────────────────────────────────────────────
-- Nije sadržaj zbog kojeg se kupuje stan. Ostaje informativno.
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" IN (18, 25);


-- ═══ KORAK 2: razdvajanje po mehanici ══════════════════════════════════════
--
-- Algoritam poznaje dvije vrste sadržaja, a bira ih `TopNPois`:
--   prag    („jedan je dovoljan")  → TopNPois 1–2
--   gustoća („više je bolje")      → TopNPois 5–10
-- Kategorija koja miješa obje ne može se ispravno ocijeniti nijednom
-- vrijednošću. Dvije to rade, i obje to kažu u nazivu.
--
-- Ovdje se NOVA kategorija stvara samo za tržnice; „komercijalna mjesta"
-- ostaju u postojećoj. Nakon ovoga moraš u sučelju prebaciti konfiguracije
-- tržnica na novu kategoriju — SQL to ne radi jer ne znam koje su.

-- Nova kategorija „Tržnice" kao PRAG (jedna je dovoljna).
INSERT INTO "Categories" (
    "Id","Name","UserFriendlyName","Section",
    "DefaultWeight","CountWeight","DistanceWeight","NoPresentWeight",
    "IsNegative","UseAreaScoring","OnlyCountWhenContainsLocation",
    "DistanceDecayFactorKm","CountSaturationK","TotalScoreWeight",
    "TopNPois","ReferenceAccessibilityA","SemanticTags")
SELECT
    (SELECT max("Id") + 1 FROM "Categories"),
    'Marketplaces','Tržnice','Tržnice i opskrba',
    3, 0, 0, 0.8,
    false, false, false,
    0.6, NULL, 3,
    1, NULL, '{walkability-shops}'
WHERE NOT EXISTS (
    SELECT 1 FROM "Categories" WHERE "UserFriendlyName" = 'Tržnice');

-- Postojeća 22 ostaje za komercijalne prostore — gustoća, ne prag.
UPDATE "Categories"
   SET "UserFriendlyName" = 'Komercijalni prostori',
       "TopNPois"         = 5,
       "TotalScoreWeight" = 1
 WHERE "Id" = 22;

-- Dućani: „komercijalne građevine" nisu sadržaj zbog kojeg se kupuje stan.
-- Samo preimenovanje — podjelu konfiguracija radiš u sučelju.
UPDATE "Categories"
   SET "UserFriendlyName" = 'Dućani i svakodnevna opskrba'
 WHERE "Id" = 2;


-- ═══ PROVJERA ══════════════════════════════════════════════════════════════
\echo '═══ Težine nakon izmjene ═══'

WITH w AS (
  SELECT c."Id",
         c."UserFriendlyName" AS kategorija,
         c."IsNegative"       AS rizik,
         greatest(0.1, abs(coalesce(c."TotalScoreWeight", c."DefaultWeight", 1.0))) AS tez,
         -- TRI stanja, ne dva. Kategorija bez ijedne konfiguracije ne ulazi u
         -- ocjenu, ali to NIJE isto što i namjerno isključena — a izgleda isto
         -- ako se gleda samo `exists(... IncludeInTotals)`.
         count(k.*)                                        AS konfiguracija,
         count(k.*) FILTER (WHERE k."IncludeInTotals")     AS ukljucenih
  FROM "Categories" c
  LEFT JOIN "Configuration" k ON k."CategoryId" = c."Id"
  GROUP BY c."Id", c."UserFriendlyName", c."IsNegative",
           c."TotalScoreWeight", c."DefaultWeight"
),
stanje AS (
  SELECT *,
         CASE WHEN konfiguracija = 0 THEN 'nema konfiguraciju'
              WHEN ukljucenih   = 0 THEN 'isključeno iz ocjene'
              ELSE '' END AS status
  FROM w
)
SELECT kategorija, rizik, tez AS tezina,
       CASE WHEN status = '' THEN
         round((100.0 * tez / sum(tez) FILTER (WHERE status = '') OVER ())::numeric, 1)
       END AS "udio %",
       status
FROM stanje
ORDER BY (status = ''), tez DESC, kategorija;

\echo ''
\echo 'Provjeri: nosi li ijedna tema i dalje očito prevelik udio?'
\echo ''

ROLLBACK;   -- ⚠ zamijeni s COMMIT; kad ti ispis odgovara
