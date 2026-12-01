-- ═══════════════════════════════════════════════════════════════════════════
-- SATURACIJA OBRAZOVANJA: 2 JE PRENIZAK PRAG ZA OCJENU 10,0
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU. Idempotentno je. Pokreće se RUČNO.
-- ⚠ NAKON OVOGA TREBA PRERAČUNATI `hex_scores` — v. dno skripte.
--
-- ZAŠTO
-- ─────
-- `ScienceBasedScoring.ResolveParams` čita `satN = cat.TopNPois ?? fallback`.
-- Fallback u kodu je podignut s 2 na 4 (v3.2), ali fallback vrijedi SAMO ako
-- stupac u bazi nije postavljen. Kategorija kojoj je `TopNPois` upisan ostaje
-- na svojoj vrijednosti i izmjena u kodu je ne dotiče.
--
-- Uz kumulativnu mjeru (koja od v3.2 gleda udaljenost) saturacija 2 znači da
-- dvije obrazovne ustanove BILO KOJE razine, na idealnoj udaljenosti, daju
-- maksimum — dakle 10,0/10 za četvrt bez srednje škole i bez fakulteta.
--
-- ŠTO SE NE MIJENJA
-- ─────────────────
-- Težine (`DefaultWeight`, `TotalScoreWeight`), decay i pragovi ostaju kakvi
-- jesu. Ovo je jedan broj: koliko sadržaja treba za maksimum.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL search_path TO public;


-- ═══ 0. STANJE PRIJE ═══════════════════════════════════════════════════════
-- Pročitaj ovo prije nego nastaviš: ako je `TopNPois` NULL, kategorija već
-- uzima fallback iz koda (4) i skripta joj nema što raditi.

SELECT "Id", "Name", "TopNPois", "DistanceDecayFactorKm", "NegativeImpactMaxDistanceKm"
FROM public."Categories"
WHERE "SemanticTags" IS NOT NULL
  AND "SemanticTags"::text[] && ARRAY['education']::text[]
ORDER BY "Id";


-- ═══ 1. PODIGNI PRAG ═══════════════════════════════════════════════════════
-- Kategorija se traži po SEMANTIČKOJ OZNACI, ne po Id-u 24 — drugi grad i
-- druga instalacija nemaju isti broj.
--
-- Samo PODIŽE. Kategoriji kojoj je operater svjesno postavio viši prag ne
-- dira se; `LEAST` bi bio tiho snižavanje tuđe odluke.

UPDATE public."Categories"
SET "TopNPois" = 4
WHERE "SemanticTags" IS NOT NULL
  AND "SemanticTags"::text[] && ARRAY['education']::text[]
  AND "TopNPois" IS NOT NULL
  AND "TopNPois" < 4;


-- ═══ 2. SAMOPROVJERA — PUCA, NE IZVJEŠTAVA ═════════════════════════════════

DO $provjera$
DECLARE
    prenisko int;
    ukupno   int;
BEGIN
    SELECT count(*) FILTER (WHERE "TopNPois" IS NOT NULL AND "TopNPois" < 4),
           count(*)
      INTO prenisko, ukupno
    FROM public."Categories"
    WHERE "SemanticTags" IS NOT NULL
      AND "SemanticTags"::text[] && ARRAY['education']::text[];

    IF ukupno = 0 THEN
        RAISE EXCEPTION
            'Nijedna kategorija nema semanticku oznaku "education". Postavi je u Manageru (Categories) pa pokreni skriptu ponovno — bez oznake ni izvjestaj ne prepoznaje obrazovne slojeve.';
    END IF;

    IF prenisko > 0 THEN
        RAISE EXCEPTION
            'Migracija nije primijenjena: % obrazovnih kategorija jos ima TopNPois < 4.', prenisko;
    END IF;
END
$provjera$;


-- ═══ 3. STANJE NAKON ═══════════════════════════════════════════════════════

SELECT "Id", "Name", "TopNPois"
FROM public."Categories"
WHERE "SemanticTags" IS NOT NULL
  AND "SemanticTags"::text[] && ARRAY['education']::text[]
ORDER BY "Id";

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- OBAVEZNO NAKON OVOGA
-- ═══════════════════════════════════════════════════════════════════════════
-- Ocjene kategorija dolaze iz živog izračuna, a ukupna ocjena i percentili iz
-- `hex_scores`. Dok hex nije preračunat, ista adresa nosi dvije osnove u istom
-- dokumentu.
--
--   1. deploy backenda (formula v3.2)
--   2. dreamdwell-hex-precompute --resolution 10 --version 3.2 \
--        --area-key city_zagreb --walk-reach-km 1.25
--   3. appsettings.json → ClientScoring:HexScoringVersion = "3.2"
--
-- Već podijeljeni izvještaji su zamrznute snimke i ostaju na staroj ocjeni.
-- Detalji: backend/WebApplication1/SCORING_ALGORITHM.md, odjeljak v3.2.
-- ═══════════════════════════════════════════════════════════════════════════
