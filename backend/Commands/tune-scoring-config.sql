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
-- PODEŠAVANJE OCJENJIVANJA — po tvojim stvarnim Id-jevima
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Napisano prema izvozu tablice `Categories` (35 redaka). Sve brojke „prije" i
-- „poslije" dobivene su pokretanjem produkcijskog koda
-- (`ScienceBasedScoring.ScoreCategory` / `ComputeTotalScore`) nad TVOJIM
-- vrijednostima, ne procjenom.
--
-- Ide po `Id`. Nazivi se ne koriste ni za što osim za čitljivost.
--
-- ⚠ PRIJE POKRETANJA: pokreni analizu na tri stvarne adrese i zapiši ukupne
--   ocjene. Bez brojke prije ne možeš razlikovati popravak od napuhavanja.
--
-- Sve je u jednoj transakciji. Na kraju je `ROLLBACK` — zamijeni ga s
-- `COMMIT` tek kad ti se ispis provjere svidi.

\pset pager off
BEGIN;

-- ═══ 1. JAVNI PRIJEVOZ — najveći pojedinačni utjecaj ═══════════════════════
--
-- Težina 9 (najviša u sustavu) i kategorija radi po `cumulative` krivulji:
-- ocjena = min(1, broj_stajališta_unutar_800m / zasićenje).
--
-- `TopNPois = 5` znači da treba PET stajališta unutar 800 m za punu ocjenu.
-- Kalibrirani fallback u kodu je 3 (UITP 2014, 400 m pješačenja). Adresa s tri
-- stajališta danas dobiva 6,40 umjesto 10,0 — i to s najvećom težinom.
--
--   3 stajališta, zasićenje 5 → 6,40
--   3 stajališta, zasićenje 3 → 10,00
UPDATE "Categories" SET "TopNPois" = 3 WHERE "Id" = 19;   -- Javni prijevoz


-- ═══ 2. POKVAREN PAD S UDALJENOŠĆU ═════════════════════════════════════════
--
-- `DistanceDecayFactorKm` je udaljenost do koje sadržaj vrijedi PUNI bod.
-- `NegativeImpactMaxDistanceKm` (unatoč imenu, čita se i za pozitivne
-- kategorije) je udaljenost iza koje vrijedi NULA.
--
-- Kod ovih šest redaka `ideal >= max`, pa `QuadraticDecay` nikad ne dođe do
-- računanja pada:
--
--     if (distKm <= idealKm) return 1.0;     // ← uvijek prvo
--     if (distKm >= maxKm)   return 0.0;
--
-- Rezultat je stepenica umjesto pada: park na 990 m vrijedi točno koliko i
-- park preko puta, a onda na 1000 m padne na nulu. Udaljenost koju kupcu
-- prikazujemo nema veze s ocjenom.
--
-- Popravak je MICANJE override-a, ne dodavanje novog: bez njega se uzimaju
-- kalibrirane vrijednosti iz koda (Parkovi 0,40/1,00; ostali 0,80/2,00).
--
-- ⚠ Parkovi će nakon ovoga u nekim slučajevima biti NIŽI (u scenariju
--   4,60 → 4,40). To je pad koji radi kako treba — prije se nije ni računao.
UPDATE "Categories" SET "DistanceDecayFactorKm" = NULL
 WHERE "Id" IN (15, 4, 23, 11, 25);
--        15 Parkovi (težina 8!) · 4 Javne usluge · 23 Vjerski sadržaji
--        11 Smještajne jedinice · 25 Benzinske postaje

-- Zatvori: ideal 3,0 > max 2,0. Kod negativne kategorije to znači da SVAKI
-- zatvor unutar 2 km daje kvalitetu 0 → ocjena 1,0, bez ikakve gradacije
-- između 100 m i 1,9 km. Fallback (0,50/2,00) vraća postupni pad.
UPDATE "Categories" SET "DistanceDecayFactorKm" = NULL WHERE "Id" = 31;


-- ═══ 3. ZASIĆENJE ZA KATEGORIJE KOJIH NIKAD NEMA PET ═══════════════════════
--
-- Ocjena s jednim sadržajem je točno 1 + 9/zasićenje:
--     zasićenje 5 → 2,80     zasićenje 3 → 4,00     zasićenje 2 → 5,50
--
-- Ovdje su kategorije kojima je pet primjeraka u susjedstvu nerealno, pa im
-- zasićenje 5 znači trajnu ocjenu ispod 3 bez obzira na stvarnu dostupnost.

-- „jedan je dobro, dva su dovoljna"
UPDATE "Categories" SET "TopNPois" = 2
 WHERE "Id" IN (3, 4, 6, 21, 22, 11, 8);
--        3  Bankomati i banke
--        4  Javne usluge
--        6  Zajednica i socijalne usluge
--        21 Turizam
--        22 Tržnice i komercijalna mjesta   ← kategorija iz tvog pitanja
--        11 Smještajne jedinice
--        8  Recikliranje

-- „tri je razuman raspon"
UPDATE "Categories" SET "TopNPois" = 3
 WHERE "Id" IN (1, 12, 14);
--        1  Kulturna i povijesna mjesta
--        12 Kultura i umjetnost
--        14 Osobne usluge

-- Parkovi: težina 8, a `TopNPois = 5` traži PET parkova unutar kilometra.
-- Kalibrirani fallback je 3 (WHO: zelena površina dosežna u 300–500 m).
-- Micanje override-a, iz istog razloga kao u koraku 2 — vraća se vrijednost
-- koja je i zamišljena.
--     1 park, zasićenje 5 → 2,80
--     1 park, zasićenje 3 → 4,00
UPDATE "Categories" SET "TopNPois" = NULL WHERE "Id" = 15;


-- ═══ 4. POGREŠNE SEMANTIČKE OZNAKE ═════════════════════════════════════════
--
-- Id 18 „Parking, benzinske postaje i EV punionice" nosi oznake
-- `{green, walkability-parks}`. To nije kozmetika — te oznake u izvještaju
-- znače dvije stvari:
--
--   1. kategorija smije postati NASLOVNA rečenica verdikta
--      (`HEADLINE_SEMANTIC_TAGS` u utils/reportConclusion.js sadrži `green`),
--      pa je moguća rečenica „Najizrazitija strana je parking, benzinske
--      postaje i EV punionice";
--   2. ulazi u „zelenilo" pri odabiru publike i SWOT prilika.
--
-- Provjereno: s tim oznakama kategorija prolazi oba filtra.
UPDATE "Categories" SET "SemanticTags" = NULL WHERE "Id" = 18;


-- ═══ ŠTO NAMJERNO NIJE DIRANO ══════════════════════════════════════════════
--
-- Id 2  Dućani (zasićenje 10, težina 7)
-- Id 5  Restorani i kafići (10, težina 5)
-- Id 7  Noćni život (10, težina 2)
--   Ondje gustoća DOISTA jest kvaliteta — deset dućana u krugu je bolja
--   lokacija od jednog. Spuštanje bi dalo desetku svakoj adresi s jednim
--   dućanom, što nije bolji scoring nego mrtav scoring. Ako ti se čini da
--   Dućani s težinom 7 pretjerano kažnjavaju periferiju, to je zaseban
--   razgovor o težini, ne o zasićenju.
--
-- Id 9  Rekreacijski sadržaji (5, težina 5)
-- Id 26 Sport i rekreacija (5, težina 5)
--   Granični slučaj. Pet sportskih sadržaja u 2 km je ostvarivo u gradu, ali
--   ne svugdje. Ostavljeno jer je prosudba, ne kvar — vrijedi pogledati nakon
--   što izmjeriš učinak ostalog.
--
-- Id 34 Klizišta — NE DIRAJ BEZ ODLUKE, ali znaj ovo:
--   težina 8 i `NegativeImpactMaxDistanceKm = 0,15`. Kad kvaliteta padne
--   ispod 0,2 (a s tako uskim rasponom pada brzo), `ComputeTotalScore`
--   primjenjuje GORNJU GRANICU 5,5 na CIJELU lokaciju. Jedna točka klizišta
--   na 120 m zaključava ukupnu ocjenu na 5,5 bez obzira na sve ostalo.
--   To je možda točno ono što želiš za stvarnu opasnost — ali je najskrivenija
--   poluga u sustavu i ne bi smjela biti nepoznata.


-- ═══ PROVJERA — pogledaj prije nego potvrdiš ═══════════════════════════════
\echo ''
\echo '═══ Nakon izmjene ═══'

WITH fallback(cat_id, sat_n, ideal, maxkm) AS (
    VALUES (19,3,0.30,0.80),(24,2,0.80,2.00),(2,5,0.40,1.50),(5,8,0.50,1.20),
           (15,3,0.40,1.00),(13,3,0.80,3.00),(16,2,2.00,8.00),(17,1,1.50,5.00),
           (20,1,0.50,2.00),(27,1,0.10,0.50),(34,1,0.20,0.80),(31,1,0.50,2.00)
)
SELECT c."Id",
       c."UserFriendlyName"                                     AS kategorija,
       coalesce(c."TotalScoreWeight", c."DefaultWeight")         AS tezina,
       coalesce(c."TopNPois", f.sat_n, 5)                        AS "zasićenje",
       coalesce(c."DistanceDecayFactorKm", f.ideal, 0.80)        AS "puni bod do",
       coalesce(c."NegativeImpactMaxDistanceKm", f.maxkm, 2.00)  AS "nula od",
       CASE WHEN c."IsNegative" THEN NULL
            ELSE round((1.0 + 9.0 / coalesce(c."TopNPois", f.sat_n, 5))::numeric, 2) END
                                                                 AS "ocjena za 1",
       CASE WHEN coalesce(c."DistanceDecayFactorKm", f.ideal, 0.80)
                 >= coalesce(c."NegativeImpactMaxDistanceKm", f.maxkm, 2.00)
            THEN '⚠ i dalje stepenica' ELSE '' END               AS provjera
FROM "Categories" c
LEFT JOIN fallback f ON f.cat_id = c."Id"
WHERE c."Id" IN (19,15,4,23,11,25,31,3,6,21,22,8,1,12,14,18)
ORDER BY tezina DESC, c."Id";

\echo ''
\echo 'Stupac „provjera" mora biti prazan za sve retke.'
\echo 'Ako negdje piše „stepenica", override nije maknut kako treba.'
\echo ''

ROLLBACK;   -- ⚠ zamijeni s COMMIT; kad ti ispis odgovara
