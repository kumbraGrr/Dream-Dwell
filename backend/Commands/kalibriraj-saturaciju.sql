-- ═══════════════════════════════════════════════════════════════════════════
-- DVA SADRŽAJA NA 723 m NE SMIJU BITI 10,0
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU. Idempotentno je. Pokreće se RUČNO.
-- ⚠ NAKON OVOGA TREBA PRERAČUNATI `hex_scores` — v. dno.
--
-- NALAZ (audit-kategorije-ocjena.sql, produkcija 21. 9. 2026.)
-- ────────────────────────────────────────────────────────────
-- Trinaest kategorija ima `TopNPois` ≤ 2. `TopNPois` je SATURACIJA: koliko
-- sadržaja na idealnoj udaljenosti daje maksimum. Prag 2 znači da dva sadržaja
-- iscrpe ljestvicu.
--
-- Za „ATMs and Banks" (prag 2, ideal 0,5 km, max 1,25 km uz doseg od 15 min),
-- dva bankomata na 723 m:
--
--     decay   = 1 − ((0,723 − 0,5) / 0,75)² = 0,911
--     quality = (0,911 + 0,911) / 2         = 0,911
--     ocjena  = 1 + 9 × 0,911               = 9,2
--
-- Izvještaj ih je zato izlistao kao PRVU SNAGU lokacije, uz tablicu koja za
-- istu kategoriju kaže „2 sadržaja, najbliži 723 m". Čitatelj s pravom pita
-- što bi onda bilo 5/10.
--
-- ŠTO OVO JEST, A ŠTO NIJE
-- ────────────────────────
-- Ovo je POSLOVNA ODLUKA o tome koliko čega čini četvrt dobro opremljenom, a
-- ne popravak greške. Vrijednosti niže su prijedlog; mijenjaju se u Manageru
-- (Categories) bez ijedne izmjene koda. Skripta samo PODIŽE prag — kategoriji
-- kojoj je operater svjesno postavio viši ne dira se.
--
-- ŠTO SE NAMJERNO NE DIRA
-- ───────────────────────
--   • „Emergency Services" (prag 1) — jedna vatrogasna postaja u blizini JEST
--     puna ocjena. Prag 1 je ondje točan, ne previd.
--   • Kategorije s težinom 0 („Plan", „Administrative", „Planning &
--     Environmental Restrictions", „National parks") — ne ulaze u ukupnu
--     ocjenu, pa im prag ništa ne mijenja.
--   • Negativne kategorije — obrnuta skala, prag ima drugo značenje.
--   • Težine, ideal i max ostaju netaknuti. Mijenja se jedan broj po kategoriji.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL search_path TO public;


-- ═══ 0. STANJE PRIJE ═══════════════════════════════════════════════════════

SELECT "Id", "Name", "TopNPois" AS saturacija, "DefaultWeight" AS tezina
FROM public."Categories"
WHERE "IsNegative" IS NOT TRUE AND "TopNPois" IS NOT NULL AND "TopNPois" <= 2
ORDER BY "TopNPois", "Id";


-- ═══ 1. NOVI PRAGOVI ═══════════════════════════════════════════════════════
-- Traži se po IMENU, ne po Id-u: druga instalacija nema iste brojeve.
-- `GREATEST` znači da skripta samo podiže.

UPDATE public."Categories" c
SET "TopNPois" = GREATEST(c."TopNPois", v.novi)
FROM (VALUES
    -- kategorija                        novi prag   obrazloženje
    ('ATMs and Banks',                   4),  -- dva bankomata nisu „najbolje moguće"
    ('Public Services',                  3),  -- težina 3; pojavljuje se kao snaga
    ('Community & Social Services',      3),
    ('Markets and Commercial Spaces',    3),  -- težina 3
    ('Tourism & Visitor Services',       3),
    ('Recycling Services',               3),
    ('Accommodation',                    3),  -- težina 0,5; mali učinak na ukupno
    ('Laundry Services',                 2)   -- jedna praonica davala je 10,0
) AS v(ime, novi)
WHERE c."Name" = v.ime
  AND c."IsNegative" IS NOT TRUE
  AND c."TopNPois" IS NOT NULL
  AND c."TopNPois" < v.novi;


-- ═══ 2. SAMOPROVJERA — PUCA, NE IZVJEŠTAVA ═════════════════════════════════

DO $provjera$
DECLARE
    pogodeno int;
    banke    int;
BEGIN
    SELECT count(*) INTO pogodeno
    FROM public."Categories"
    WHERE "Name" IN ('ATMs and Banks', 'Public Services', 'Community & Social Services',
                     'Markets and Commercial Spaces', 'Tourism & Visitor Services',
                     'Recycling Services', 'Accommodation', 'Laundry Services');

    IF pogodeno = 0 THEN
        RAISE EXCEPTION
            'Nijedna od navedenih kategorija ne postoji pod tim imenom. Druga instalacija ima druge nazive — uskladi popis u ovoj skripti prije pokretanja.';
    END IF;

    SELECT "TopNPois" INTO banke FROM public."Categories" WHERE "Name" = 'ATMs and Banks';
    IF banke IS NOT NULL AND banke < 4 THEN
        RAISE EXCEPTION
            'Migracija nije primijenjena: ATMs and Banks jos ima saturaciju %.', banke;
    END IF;
END
$provjera$;


-- ═══ 3. STANJE NAKON ═══════════════════════════════════════════════════════
-- Popis onoga što je OSTALO na pragu ≤ 2 — provjeri je li svaki od njih
-- namjeran (Emergency Services jest; kategorije s težinom 0 su bezopasne).

SELECT "Id", "Name", "TopNPois" AS saturacija, "DefaultWeight" AS tezina,
       CASE WHEN COALESCE("DefaultWeight", 0) = 0 THEN 'ne ulazi u ocjenu' ELSE 'provjeri' END AS napomena
FROM public."Categories"
WHERE "IsNegative" IS NOT TRUE AND "TopNPois" IS NOT NULL AND "TopNPois" <= 2
ORDER BY "TopNPois", "Id";

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- OBAVEZNO NAKON OVOGA
-- ═══════════════════════════════════════════════════════════════════════════
-- `precompute.py` čita `TopNPois` IZ BAZE. Verzija 3.3 je izračunata prije
-- ove skripte i zato nosi stare pragove — „Bankomati i banke 10,0" u njoj
-- ostaje. Hex mora ponovno, u NOVU verziju:
--
--   dreamdwell-hex-precompute --resolution 10 --version 3.4 --walk-reach-km 1.25 --workers 4
--
-- ⚠ BEZ `--area-key`. Mreža mora pokrivati ŽUPANIJU, ne samo grad.
--    `update_zone_ranks` računa zonske percentile samo nad heksagonima koji
--    postoje, pa gradski bbox (~92.000 ćelija) ostavlja županijske adrese bez
--    ocjene i bez percentila. Cijela županija je ~533.000 ćelija.
--
--    Nizak prosjek te mreže (oko 3/10) NIJE problem: mreža je većinom
--    neizgrađeno područje. Naslovni postotak u izvještaju zato više nije nad
--    cijelom mrežom nego nad ZONOM — `primaryZoneKey` iz `ST_Intersects` nad
--    `Admin_areas`, pa gradska adresa dobiva gradski prosjek, a županijska
--    županijski.
--
-- Pa tek onda: appsettings.json → ClientScoring:HexScoringVersion = "3.4".
--
-- Provjera prije toga: `provjeri-hex-verziju.sql` (opseg, zone, je li prosjek
-- pao u odnosu na prethodnu verziju — ako nije, ova skripta nije prošla).
-- ═══════════════════════════════════════════════════════════════════════════
