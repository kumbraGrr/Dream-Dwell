-- ═══════════════════════════════════════════════════════════════════════════
-- ZAŠTO KATEGORIJA S DVA SADRŽAJA NA 723 m DOBIVA 10,0
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT.
--
-- ŠTO SE TRAŽI
-- ────────────
-- U izvještaju za Ulicu Vilima Korajca 37 „Bankomati i banke" stoje kao prva
-- snaga s ocjenom 10,0, a tablica 1.4 za istu kategoriju kaže 2 sadržaja,
-- najbliži 723 m. Po ZADANIM parametrima to bi bilo 4,5:
--
--     DefaultParams = ideal 0,80 km · max 2,00 km · saturacija 5
--     uz Scoring:WalkReachKm = 1,25  →  max 1,25 · ideal 0,625
--     decay(0,723) = 1 − ((0,723−0,625)/0,625)² = 0,975
--     quality = (0,975 + 0,975) / 5 = 0,39  →  ocjena 4,5
--
-- Da bi ispalo 10,0, `quality` mora biti 1,0 — a to s dva sadržaja znači da je
-- `maxPossible` najviše 2. `maxPossible` je saturacija, a saturacija se čita
-- iz `TopNPois`:
--
--     ScienceBasedScoring.ResolveParams:
--       satN = cat.TopNPois ?? fallback.SaturationCount
--
-- Ako je `TopNPois` za tu kategoriju upisan na 1 ili 2, sve je objašnjeno i
-- popravak je jedan broj. Ako je NULL, ocjena ne dolazi iz živog izračuna nego
-- iz `hex_scores` i traži drugu provjeru (upit 3).
--
-- ⚠ TopNPois NIJE „koliko ih prikazati". To je broj sadržaja NA IDEALNOJ
--    UDALJENOSTI koji daje maksimum. Niska vrijednost = kategoriju je lako
--    zasititi = 10,0 uz malo sadržaja.

\pset pager off


-- ═══ 1. SVI PARAMETRI OCJENE, PO KATEGORIJI ════════════════════════════════
-- `sat_izvor` odmah kaže odakle saturacija dolazi. Gledaj redom:
--   • `prenisko` = da  → kategorija se zasićuje s 1–2 sadržaja. To je uzrok.
--   • ideal/max   → ako je `max` manji od 1,25 km, doseg je uži od 15 minuta.
--   • `IsNegative` → za te vrijedi OBRNUTA skala; 10 znači „opasnost daleko".

SELECT
    c."Id",
    c."Name",
    c."SemanticTags"                  AS oznake,
    c."TopNPois"                      AS saturacija,
    CASE WHEN c."TopNPois" IS NULL
         THEN 'fallback iz koda'
         ELSE 'iz baze' END           AS sat_izvor,
    (c."TopNPois" IS NOT NULL AND c."TopNPois" <= 2) AS prenisko,
    c."DistanceDecayFactorKm"         AS ideal_km,
    c."NegativeImpactMaxDistanceKm"   AS max_km,
    c."DefaultWeight"                 AS tezina,
    c."TotalScoreWeight"              AS tezina_ukupno,
    c."IsNegative"                    AS negativna
FROM public."Categories" c
ORDER BY
    (c."TopNPois" IS NOT NULL AND c."TopNPois" <= 2) DESC NULLS LAST,
    c."Id";


-- ═══ 2. SAMO SUMNJIVE ═══════════════════════════════════════════════════════
-- Kratki popis za odluku. Ako je prazan, saturacija nije uzrok i idi na upit 3.

SELECT c."Id", c."Name", c."TopNPois" AS saturacija
FROM public."Categories" c
WHERE c."IsNegative" IS NOT TRUE
  AND c."TopNPois" IS NOT NULL
  AND c."TopNPois" <= 2
ORDER BY c."TopNPois", c."Id";


-- ═══ 3. AKO SATURACIJA NIJE UZROK: ODAKLE OCJENA ═══════════════════════════
-- `ClientScoring:LocationScoreSource` je „Hybrid" — ocjena zna doći iz
-- `hex_scores`. Hex broji sadržaje u krugu zračne udaljenosti, a izvještaj ih
-- broji unutar STVARNE pješačke izokrone. U naselju s malo prolaza kroz blok
-- razlika zna biti velika, pa „2 sadržaja" i visoka ocjena opisuju različita
-- područja.
--
-- Ovaj upit pokazuje koju je verziju backend zadnju upisao i koliko točaka
-- nosi; usporedi s `ClientScoring:HexScoringVersion` u appsettings.json.

SELECT scoring_version, resolution, hex_count, avg_score, min_score, max_score, computed_at
FROM scoring_metadata
ORDER BY computed_at DESC
LIMIT 5;


-- ═══════════════════════════════════════════════════════════════════════════
-- ŠTO S ODGOVOROM
-- ═══════════════════════════════════════════════════════════════════════════
-- Upit 2 vraća retke  → saturacija je uzrok. Podizanje je jedan UPDATE po
--   kategoriji, po uzoru na `raise-education-saturation.sql`, i traži ponovni
--   izračun hexa s novom verzijom.
--
-- Upit 2 prazan  → uzrok je razlika između kruga (hex) i izokrone (izvještaj).
--   To se NE rješava težinama nego time da uz ocjenu stoji broj iz istog
--   područja iz kojeg je ocjena računata — isti popravak kao za „149 naspram
--   140" u sekciji 1.4.
-- ═══════════════════════════════════════════════════════════════════════════
