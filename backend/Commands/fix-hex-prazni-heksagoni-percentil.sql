-- ═══════════════════════════════════════════════════════════════════════════
-- PRAZNI HEKSAGONI NE ULAZE U OCJENU NI U POSTOTAK
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ŠTO JE BILO KRIVO
-- ─────────────────
-- Heksagon bez ijednog sadržaja u dohvatu dobivao je ukupnu ocjenu točno 5,00
-- (`precompute.py::compute_total_score` za prazan popis). U mreži 3.5 takvih je
-- 170 135 od 533 543 — polja i šume izvan grada — i svi su ulazili u globalni
-- postotak (`hex_scores.percentile_rank`):
--
--     ocjena 4,9 → „bolja od 63 %"      ocjena 5,1 → „bolja od 95 %"
--
-- Skok od 32 boda zbog desetinke, jer je između njih stajalo 170 tisuća
-- izmišljenih petica.
--
-- ŠTO OVA SKRIPTA RADI (samo podaci, shema se ne mijenja)
-- ───────────────────────────────────────────────────────
--   1. prazni heksagoni s izmišljenih 5,00 → total_score i percentile_rank NULL
--   2. globalni postotak ponovno, samo nad heksagonima koji imaju ocjenu
--   3. zonski rangovi (hex_zone_ranks): briše retke praznih heksagona i
--      ponovno rangira OSTALE UNUTAR ZONE U KOJOJ VEĆ JESU — pripadnost zoni
--      se ne računa iznova, pa skripta ne ovisi o nazivima zona ni geometriji
--   4. scoring_metadata: broj/prosjek/min/max samo nad heksagonima s ocjenom
--
-- Ista pravila od sada primjenjuje i `backend/Scripts/hex_scores/precompute.py`
-- (NO_SCORE), pa sljedeći izračun mreže ne vraća stanje. Ova skripta popravlja
-- mrežu koja je VEĆ u bazi, bez ponovnog izračuna ocjena.
--
-- IDEMPOTENTNO: drugo pokretanje ne nalazi ništa za promijeniti.
-- Pokretanje:  psql -h localhost -U postgres -d DreamDwell -f backend/Commands/fix-hex-prazni-heksagoni-percentil.sql
--
-- Gradski postotak (city_zagreb) se NE mijenja — u gradu praznih heksagona
-- nema. Mijenja se globalni postotak i, malo, županijski (1 880 praznih).

BEGIN;
SET LOCAL search_path TO public;

-- ── 1. Prazni heksagoni nemaju ocjenu ────────────────────────────────────────
-- `__meta__` nije kategorija (bilješke izračuna), pa se ne broji kao sadržaj.
-- `total_score = 5.00` je namjerno uži uvjet: dira se samo ono što je nastalo
-- iz grane za prazan popis, ništa drugo.
UPDATE public.hex_scores
   SET total_score     = NULL,
       percentile_rank = NULL
 WHERE (COALESCE(category_scores, '{}'::jsonb) - '__meta__') = '{}'::jsonb
   AND total_score = 5.00;

-- ── 2. Globalni postotak samo nad heksagonima s ocjenom ─────────────────────
-- Bez `IS NOT NULL` Postgres bi NULL-ove poredao na kraj i dao im 100 %.
WITH ranked AS (
    SELECT h3_index,
           ROUND((PERCENT_RANK() OVER (
               PARTITION BY resolution, scoring_version
               ORDER BY total_score
           ) * 100)::numeric, 1) AS pct
      FROM public.hex_scores
     WHERE total_score IS NOT NULL
)
UPDATE public.hex_scores hs
   SET percentile_rank = r.pct
  FROM ranked r
 WHERE hs.h3_index = r.h3_index
   AND hs.percentile_rank IS DISTINCT FROM r.pct;

UPDATE public.hex_scores
   SET percentile_rank = NULL
 WHERE total_score IS NULL
   AND percentile_rank IS NOT NULL;

-- ── 3. Zonski rangovi ───────────────────────────────────────────────────────
DELETE FROM public.hex_zone_ranks zr
 USING public.hex_scores hs
 WHERE zr.h3_index        = hs.h3_index
   AND zr.resolution      = hs.resolution
   AND zr.scoring_version = hs.scoring_version
   AND hs.total_score IS NULL;

WITH ranked AS (
    SELECT zr.h3_index, zr.resolution, zr.scoring_version, zr.zone_key,
           ROUND((PERCENT_RANK() OVER (
               PARTITION BY zr.resolution, zr.scoring_version, zr.zone_key
               ORDER BY hs.total_score
           ) * 100)::numeric, 1) AS pct,
           NTILE(10) OVER (
               PARTITION BY zr.resolution, zr.scoring_version, zr.zone_key
               ORDER BY hs.total_score
           ) AS dec
      FROM public.hex_zone_ranks zr
      JOIN public.hex_scores hs
        ON hs.h3_index        = zr.h3_index
       AND hs.resolution      = zr.resolution
       AND hs.scoring_version = zr.scoring_version
     WHERE hs.total_score IS NOT NULL
)
UPDATE public.hex_zone_ranks zr
   SET percentile_rank = r.pct,
       decile          = r.dec,
       computed_at     = NOW()
  FROM ranked r
 WHERE zr.h3_index        = r.h3_index
   AND zr.resolution      = r.resolution
   AND zr.scoring_version = r.scoring_version
   AND zr.zone_key        = r.zone_key
   AND (zr.percentile_rank IS DISTINCT FROM r.pct OR zr.decile IS DISTINCT FROM r.dec);

-- ── 4. Metapodaci mreže ─────────────────────────────────────────────────────
UPDATE public.scoring_metadata m
   SET hex_count = s.n,
       avg_score = s.avg_score,
       min_score = s.min_score,
       max_score = s.max_score
  FROM (
        SELECT scoring_version,
               COUNT(total_score)                  AS n,
               ROUND(AVG(total_score)::numeric, 2) AS avg_score,
               MIN(total_score)                    AS min_score,
               MAX(total_score)                    AS max_score
          FROM public.hex_scores
         GROUP BY scoring_version
       ) s
 WHERE m.scoring_version = s.scoring_version
   AND (m.hex_count IS DISTINCT FROM s.n OR m.avg_score IS DISTINCT FROM s.avg_score);

-- ── Samoprovjera — puca, ne izvještava ──────────────────────────────────────
DO $verify$
DECLARE
    n_fake_five   bigint;
    n_null_pct    bigint;
    n_pct_no_sc   bigint;
    n_zone_empty  bigint;
BEGIN
    SELECT COUNT(*) INTO n_fake_five
      FROM public.hex_scores
     WHERE (COALESCE(category_scores, '{}'::jsonb) - '__meta__') = '{}'::jsonb
       AND total_score IS NOT NULL;
    IF n_fake_five > 0 THEN
        RAISE EXCEPTION 'Prazni heksagoni i dalje imaju ocjenu: % redaka', n_fake_five;
    END IF;

    SELECT COUNT(*) INTO n_null_pct
      FROM public.hex_scores
     WHERE total_score IS NOT NULL AND percentile_rank IS NULL;
    IF n_null_pct > 0 THEN
        RAISE EXCEPTION 'Heksagoni s ocjenom bez postotka: % redaka', n_null_pct;
    END IF;

    SELECT COUNT(*) INTO n_pct_no_sc
      FROM public.hex_scores
     WHERE total_score IS NULL AND percentile_rank IS NOT NULL;
    IF n_pct_no_sc > 0 THEN
        RAISE EXCEPTION 'Heksagoni bez ocjene s postotkom: % redaka', n_pct_no_sc;
    END IF;

    SELECT COUNT(*) INTO n_zone_empty
      FROM public.hex_zone_ranks zr
      JOIN public.hex_scores hs
        ON hs.h3_index = zr.h3_index
       AND hs.resolution = zr.resolution
       AND hs.scoring_version = zr.scoring_version
     WHERE hs.total_score IS NULL;
    IF n_zone_empty > 0 THEN
        RAISE EXCEPTION 'Zonski rang i dalje postoji za prazne heksagone: % redaka', n_zone_empty;
    END IF;
END
$verify$;

COMMIT;
