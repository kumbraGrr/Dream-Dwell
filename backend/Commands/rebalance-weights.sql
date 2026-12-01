-- ╔═════════════════════════════════════════════════════════════════════════╗
-- ║  ⚠ ZAMIJENJENO — pokreni `set-scoring-target-state.sql` umjesto ovoga   ║
-- ╚═════════════════════════════════════════════════════════════════════════╝
--
-- Sadržaj ove datoteke uključen je u `set-scoring-target-state.sql`, koja
-- postavlja KONAČNO stanje i idempotentna je — ne ovisi o tome što je dosad
-- pokrenuto ni kojim redom. Dvije datoteke koje se preklapaju su i dovele do
-- miješanog stanja u bazi.
--
-- Ostaje kao zapis obrazloženja; ne pokreći je.

-- ═══════════════════════════════════════════════════════════════════════════
-- PREBALANSIRANJE TEŽINA — zamjena za `restructure-categories.sql`
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ `restructure-categories.sql` NE POKREĆI. Ova datoteka ga zamjenjuje.
--   Ako si ga pokrenuo, završava s `ROLLBACK` pa nije ništa spremio.
--
-- ZAŠTO JE PRETHODNI PRIJEDLOG BIO KRIV
-- ────────────────────────────────────
-- Ondje sam „spajao dvojnike" tako da im postavim
-- `Configuration.IncludeInTotals = false`, uz pretpostavku da preživjela
-- kategorija preuzme njihov sadržaj. **Ne preuzima.**
--
-- Petnaest kategorija dijeli `POI_fresh`, a svaka iz nje filtrira SVOJE
-- `fclass` vrijednosti. „Parkovi", „Rekreacijski sadržaji" i „Sport i
-- rekreacija" gotovo sigurno ne pokrivaju iste vrste — park nije igralište
-- nije sportski teren. Isključivanjem dviju od njih ti se objekti **gube iz
-- ocjene i nitko ih ne naslijedi**.
--
-- Uz to, provjereno u `ScienceScoreCalculator`: kod
-- `IncludeInTotals = false` točke i dalje ulaze u `pointByCat` (kategorija se
-- OCJENJUJE), ali `countInTotals` ostaje 0. Kupcu bi na ekranu pisalo
--
--     „Sport i rekreacija · 0 sadržaja · 7,5/10"
--
-- — ocjena uz nula sadržaja. To je točno ona vrsta proturječja koju cijelu
-- ovu sesiju uklanjamo iz izvještaja.
--
-- ŠTO OSTAJE TOČNO
-- ────────────────
-- Nalaz o raspodjeli težine stoji: rekreacija nosi 14,9 % kroz tri kategorije,
-- dvostruko više od javnog prijevoza. Ali ispravak je **snižavanje težina**, a
-- ne izbacivanje kategorija. Sadržaj ostaje u ocjeni, mijenja se samo koliko
-- vrijedi.
--
-- Sve je u transakciji koja završava s `ROLLBACK`.

\pset pager off


-- ═══ KORAK 0: jesu li to uopće dvojnici? ═══════════════════════════════════
-- Odlučujuće pitanje, i jedino koje ne mogu provjeriti bez tvojih podataka.
-- Ako dvije kategorije polažu pravo na RAZLIČITE fclass vrijednosti, one nisu
-- dvojnici nego dopune — i tada je snižavanje težine jedina ispravna izmjena.
\echo '═══ KORAK 0: koje vrste polaže koja kategorija ═══'

SELECT cat."Id",
       cat."UserFriendlyName"                       AS kategorija,
       c."TableName"                                AS tablica,
       c."UserFriendlyName"                         AS sloj,
       coalesce(array_to_string(c."TypeValues", ', '), '⚠ BEZ FILTRA') AS "vrste (fclass)"
FROM "Configuration" c
JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE cat."Id" IN (15, 9, 26,    -- parkovi / rekreacija / sport
                   13, 16,       -- zdravstvo / zdravstvene ustanove
                   4, 6,         -- javne usluge / zajednica
                   12, 1,        -- kultura / povijesna mjesta
                   2, 22)        -- dućani / tržnice i komercijalna
ORDER BY cat."Id", sloj;

\echo ''
\echo 'Preklapaju li se popisi vrsta → dvojnici su. Ne preklapaju → dopune su,'
\echo 'i tada je snižavanje težine jedini ispravan potez.'
\echo ''


BEGIN;

-- ═══ KORAK 1: snizi težine, ne diraj sadržaj ═══════════════════════════════
--
-- Cilj je da nijedna tema ne nosi bitno više od javnog prijevoza (9), koji je
-- za svakodnevni život najvažniji. Sve kategorije OSTAJU u ocjeni.
--
--   tema                 sada          poslije
--   rekreacija+parkovi   18,0 (14,9%)   9,0 (8,5%)
--   zdravlje             12,0 (10,0%)   9,0 (8,5%)
--   prijevoz              9,0 ( 7,5%)   9,0 (8,5%)
--   obrazovanje           8,0 ( 6,6%)   8,0 (7,6%)
--   kultura               5,0 ( 4,1%)   3,5 (3,3%)
--   javne/socijalne       5,0 ( 4,1%)   3,5 (3,3%)

-- Zelenilo i rekreacija: 18,0 → 9,0
UPDATE "Categories" SET "TotalScoreWeight" = 5   WHERE "Id" = 15;  -- Parkovi
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 9;   -- Rekreacijski sadržaji
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 26;  -- Sport i rekreacija

-- Zdravstvo: 12,0 → 9,0
UPDATE "Categories" SET "TotalScoreWeight" = 6   WHERE "Id" = 13;  -- Zdravstvo
UPDATE "Categories" SET "TotalScoreWeight" = 3   WHERE "Id" = 16;  -- Zdravstvene ustanove

-- Javne i socijalne: 5,0 → 3,5
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 4;   -- Javne usluge
UPDATE "Categories" SET "TotalScoreWeight" = 1.5 WHERE "Id" = 6;   -- Zajednica i socijalne

-- Kultura: 5,0 → 3,5
UPDATE "Categories" SET "TotalScoreWeight" = 2   WHERE "Id" = 12;  -- Kultura i umjetnost
UPDATE "Categories" SET "TotalScoreWeight" = 1.5 WHERE "Id" = 1;   -- Kulturna i povijesna


-- ═══ KORAK 2: slojevi koji ne opisuju lokaciju ═════════════════════════════
--
-- Ovo su JEDINE kategorije koje doista treba izbaciti iz ocjene, i ne zato
-- što se preklapaju nego zato što nisu sadržaj:
--
--   33 Administrativne jedinice          — granica naselja
--   32 Nacionalni parkovi / Park šume    — površina, ne dostupnost
--
-- Obje imaju težinu 0 u bazi, ali `ComputeTotalScore` radi
-- `Math.Max(0.1, |w|)` pa svejedno ulaze s 0,1. Težina 0 ih ne izbacuje —
-- izbacuje ih samo `IncludeInTotals = false`.
--
-- ⚠ Kod njih nema gubitka sadržaja jer se i danas ne broje kao sadržaj
--   (težina 0 je bila namjera; samo nije radila).
UPDATE "Configuration" SET "IncludeInTotals" = false
 WHERE "CategoryId" IN (32, 33);


-- ═══ ŠTO SAM POVUKAO IZ PRETHODNOG PRIJEDLOGA ══════════════════════════════
--
-- 1. `IncludeInTotals = false` za 9, 26, 16, 6, 1, 18, 25 — POVUČENO.
--    Gubi sadržaj iz ocjene i daje „0 sadržaja" uz ocjenu na ekranu.
--
-- 2. `INSERT` nove kategorije „Tržnice" — POVUČENO.
--    Kategorija bez ijedne konfiguracije ne radi ništa, a ostaje u sustavu kao
--    zamka: pojavi se u popisima, nikad ništa ne vrati, i sljedeći čitatelj ne
--    zna je li zaboravljena ili namjerna. Ako želiš razdvojiti tržnice od
--    komercijalnih prostora, napravi to u sučelju — stvori kategoriju i
--    prebaci konfiguracije u ISTOM potezu. SQL to ne može jer ne zna koje su.
--
-- 3. Preimenovanje 22 u „Komercijalni prostori" — POVUČENO.
--    Nema smisla dok se konfiguracije ne razdvoje; inače kategorija koja i
--    dalje sadrži tržnice piše da su komercijalni prostori.
--
-- Ostaje iz `tune-scoring-config.sql`: zasićenja, pokvaren pad, oznake za
-- Id 18. To su kvarovi, ne prosudbe, i vrijede neovisno o ovome.


-- ═══ PROVJERA ══════════════════════════════════════════════════════════════
\echo '═══ Raspodjela težine nakon izmjene ═══'

WITH w AS (
  SELECT c."Id", c."UserFriendlyName" AS kategorija, c."IsNegative" AS rizik,
         greatest(0.1, abs(coalesce(c."TotalScoreWeight", c."DefaultWeight", 1.0))) AS tez,
         count(k.*)                                    AS konfiguracija,
         count(k.*) FILTER (WHERE k."IncludeInTotals") AS ukljucenih
  FROM "Categories" c
  LEFT JOIN "Configuration" k ON k."CategoryId" = c."Id"
  GROUP BY c."Id", c."UserFriendlyName", c."IsNegative",
           c."TotalScoreWeight", c."DefaultWeight"
),
s AS (SELECT *, CASE WHEN konfiguracija = 0 THEN 'nema konfiguraciju'
                     WHEN ukljucenih = 0   THEN 'izvan ocjene'
                     ELSE '' END AS status FROM w)
SELECT kategorija, rizik, tez AS tezina,
       CASE WHEN status = '' THEN
         round((100.0 * tez / sum(tez) FILTER (WHERE status = '') OVER ())::numeric, 1)
       END AS "udio %",
       status
FROM s
ORDER BY (status = ''), tez DESC, kategorija;

\echo ''
\echo 'Provjeri: nijedna kategorija sa sadržajem ne smije biti „izvan ocjene".'
\echo 'Ondje smiju biti samo administrativne granice i informativni slojevi.'
\echo ''

ROLLBACK;   -- ⚠ zamijeni s COMMIT; kad ti ispis odgovara
