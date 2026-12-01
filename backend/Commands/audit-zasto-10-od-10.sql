-- ═══════════════════════════════════════════════════════════════════════════
-- ZAŠTO JEDAN OBJEKT NA ~950 m DOBIVA 10/10  (Korajca 37, izvještaj 23)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija.
--
-- Izvještaj:  Bankomati i banke 10,0 — 2 sadržaja, najbliži 952 m
--             Javne usluge 10,0       — 2 sadržaja, najbliži 950 m
--             Smještajne jedinice 10,0 — 1 sadržaj na 939 m
--
-- Po formuli u kodu (doseg 15 min = 1,25 km, ideal ≤ 0,625 km, saturacija ≥ 3)
-- jedan objekt na 939 m daje ~3,2, a dva bankomata na ~950 m ~3,7. Da ispadne
-- 10,0, mora vrijediti JEDNO od:
--   A) saturacija (TopNPois) je 1–2 — kalibracija nije primijenjena;
--   B) hex_scores je računat BEZ dosega (ideal = DistanceDecayFactorKm ≥ 1 km,
--      pa je sve do 1 km „idealno blizu");
--   C) hex broji DRUGE sadržaje nego izvještaj (npr. sve bankomate iz POI_fresh,
--      ili isti objekt dvaput kroz dvije konfiguracije).
-- Upiti niže razlikuju ta tri slučaja. Rezultat pošalji natrag.

\pset pager off

-- ═══ 1. PARAMETRI SUMNJIVIH KATEGORIJA ═════════════════════════════════════
-- A je potvrđen ako je saturacija ≤ 2; B je vjerojatan ako je ideal_km ≥ 0,9.
SELECT c."Id", c."Name", c."UserFriendlyName",
       c."TopNPois"                    AS saturacija,
       c."DistanceDecayFactorKm"       AS ideal_km,
       c."NegativeImpactMaxDistanceKm" AS max_km,
       c."DefaultWeight", c."TotalScoreWeight"
  FROM public."Categories" c
 WHERE c."IsNegative" IS NOT TRUE
 ORDER BY c."TopNPois" NULLS FIRST, c."Id";

-- ═══ 2. HEX ZA ADRESU (najbliži centroid) — što je hex stvarno izračunao ══
-- `method`, `count` i `nearest_km` po kategoriji. Ako je count veći nego u
-- izvještaju → slučaj C. Ako method = 'toolkit' → ocjene kategorija ne dolaze
-- iz ove formule uopće.
WITH h AS (
    SELECT *
      FROM public.hex_scores
     ORDER BY (center_lat - 45.803697)^2 + (center_lon - 15.883242)^2
     LIMIT 1
)
SELECT h.h3_index, h.resolution, h.scoring_version, h.computed_at, h.total_score,
       kv.key                             AS category_id,
       kv.value->>'category_name'         AS kategorija,
       (kv.value->>'score')::numeric      AS ocjena,
       (kv.value->>'count')::int          AS broj,
       (kv.value->>'nearest_km')::numeric AS najblizi_km,
       (kv.value->>'quality')::numeric    AS quality,
       kv.value->>'method'                AS metoda
  FROM h, jsonb_each(h.category_scores) kv
 ORDER BY ocjena DESC NULLS LAST;

-- ═══ 3. KOLIKO KONFIGURACIJA PUNI ISTU KATEGORIJU ══════════════════════════
-- precompute.py ne uklanja duplikate po koordinati: dvije konfiguracije nad
-- sličnim podacima = isti objekt dvaput → saturacija se dosegne prerano.
SELECT c."Name" AS kategorija, count(*) AS konfiguracija,
       string_agg(cfg."TableName" || coalesce(' [' || array_to_string(cfg."TypeValues", ',') || ']', ' [sve]'), '; ') AS izvori
  FROM public."Configuration" cfg
  JOIN public."Categories" c ON c."Id" = cfg."CategoryId"
 WHERE cfg."GeomType" = 'Point'
 GROUP BY c."Name"
HAVING count(*) > 1
 ORDER BY count(*) DESC;
