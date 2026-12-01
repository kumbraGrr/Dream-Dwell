-- ═══════════════════════════════════════════════════════════════════════════
-- JE LI KALIBRACIJA UŠLA U HEX
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA.
--
-- POVOD
-- ─────
-- `scoring_metadata` pokazuje tri verzije s identičnim brojkama:
--
--     3.4 / 3.3 / 3.2   533543 ćelija   prosjek 2.90   min 1.00   max 10.00
--
-- Između njih mijenjali su se: formula kumulativne mjere (javni prijevoz,
-- težina 9; obrazovanje, težina 8), saturacija obrazovanja 2 → 4, sužavanje
-- vrsta visokih učilišta i saturacija osam kategorija.
--
-- ⚠ IDENTIČAN PROSJEK NIJE DOKAZ DA IZRAČUN NIJE PROŠAO. Prva verzija ovog
--    komentara je tu pogriješila i zaključak je bio kriv. Prosjek se računa
--    nad 533.543 ćelije, a ogromna većina je neizgrađeno područje pribijeno uz
--    donju granicu; oko 20.000 ćelija nosi `no_data_in_reach`. Promjena koja
--    pomakne nekoliko desetaka tisuća gradskih ćelija utopi se ispod druge
--    decimale globalnog prosjeka.
--
-- Zato se ovdje ne gleda agregat mreže nego POJEDINAČNA KATEGORIJA, i to samo
-- u ćelijama u kojima ona doista ima sadržaja.
--
-- ⚠ USPUT, VAŽNO ZA POVRATAK NA STARU VERZIJU: `hex_scores` ima PRIMARY KEY na
--    `h3_index`, a precompute radi `ON CONFLICT (h3_index) DO UPDATE …
--    scoring_version = EXCLUDED…`. Svaka verzija PREPISUJE prethodnu U ISTOM
--    RETKU — unutar jedne rezolucije u tablici postoji samo JEDNA verzija.
--    Retci u `scoring_metadata` su povijesne snimke, ne podaci na koje se može
--    vratiti. Povratak traži ponovni izračun.
-- ═══════════════════════════════════════════════════════════════════════════

\pset pager off


-- ═══ 1. KOJA JE VERZIJA DOISTA U TABLICI ═══════════════════════════════════
-- Po rezoluciji mora biti TOČNO jedna, i za radnu rezoluciju (10) mora se
-- poklapati s `ClientScoring:HexScoringVersion`. Ako se ne poklapa, `Ver()`
-- nema pričuvu i svaki hex upit vraća prazno — nema ukupne ocjene ni
-- percentila, nigdje.

SELECT scoring_version, resolution, count(*) AS celija, MIN(computed_at) AS najstarija
FROM hex_scores
GROUP BY scoring_version, resolution
ORDER BY celija DESC;


-- ═══ 2. BANKOMATI: GLEDA SE PROSJEK, NE MAKSIMUM ═══════════════════════════
--
-- „ATMs and Banks" ima saturaciju 4 (prije 2), ideal 0,5 km, max 1,25 km, i
-- ide gravitacijskom granom. Strop za ćeliju s TOČNO DVA sadržaja je tada
-- 2/4 = 0,5 kvalitete, dakle ocjena 5,5. Sa saturacijom 2 strop je 10,0.
--
-- ⚠ Prva verzija ovog upita zastavljala je MAKSIMUM i lažno prijavila kvar.
--    Ćelije nastale spajanjem više uzoraka (`_merge_toolkit_sample_results`)
--    nemaju `count` i `score` iz istog izračuna — jedan uzorak je dao broj,
--    prosjek više njih ocjenu. Zato prosjek, i zato su takve ćelije izuzete.

WITH atm AS (
    SELECT
        (category_scores -> '3' ->> 'count')::int      AS broj,
        (category_scores -> '3' ->> 'score')::numeric  AS ocjena
    FROM hex_scores
    WHERE category_scores ? '3'
      AND COALESCE(category_scores -> '3' ->> 'method', '') <> 'hex_multi_sample_mean'
)
SELECT
    broj                   AS sadrzaja,
    count(*)               AS celija,
    ROUND(AVG(ocjena), 2)  AS prosjecna_ocjena,
    MAX(ocjena)            AS najvisa_ocjena,
    CASE
        WHEN broj = 2 AND AVG(ocjena) > 6 THEN 'STARA SATURACIJA (2) — strop bi bio 5,5'
        WHEN broj = 1 AND AVG(ocjena) > 4 THEN 'STARA SATURACIJA (2) — strop bi bio 3,25'
        ELSE 'ocekivano za saturaciju 4'
    END                    AS nalaz
FROM atm
WHERE broj IS NOT NULL AND broj BETWEEN 1 AND 6
GROUP BY broj
ORDER BY broj;


-- ═══ 3. OBRAZOVANJE: NAJJASNIJI POKAZATELJ ═════════════════════════════════
--
-- Ovo je upit koji je razriješio dvojbu. Stara kumulativna mjera glasila je
-- `min(1, count / 2)` i davala je TOČNO 10,00 SVAKOJ ćeliji s dvije ili više
-- ustanova — bez iznimke, jer udaljenost u nju nije ulazila.
--
-- ⚠ Usporedi `s_dvije_i_vise` i `na_tocno_10`:
--     jednaki           → stara formula je u pogonu
--     `na_tocno_10` manji → nova formula radi (decay rijetko iznosi točno 1
--                           za sve sadržaje, pa okrugla desetka postaje rijetka)

WITH edu AS (
    SELECT
        (category_scores -> '24' ->> 'count')::int     AS broj,
        (category_scores -> '24' ->> 'score')::numeric AS ocjena,
        (category_scores -> '24' ->> 'method')         AS metoda
    FROM hex_scores
    WHERE category_scores ? '24'
)
SELECT
    metoda,
    count(*)                                              AS celija,
    count(*) FILTER (WHERE broj >= 2)                     AS s_dvije_i_vise,
    count(*) FILTER (WHERE broj >= 2 AND ocjena = 10.00)  AS na_tocno_10,
    ROUND(AVG(ocjena) FILTER (WHERE broj >= 2), 2)        AS prosjek_s_dvije_i_vise
FROM edu
GROUP BY metoda
ORDER BY celija DESC;


-- ═══════════════════════════════════════════════════════════════════════════
-- STUPAC `metoda` — OD SLJEDEĆEG IZRAČUNA NADALJE
-- ═══════════════════════════════════════════════════════════════════════════
-- `method` se zapisuje u `category_scores` pri izračunu i najbrže odaje koja
-- je verzija formule radila:
--
--   `cumulative_opportunity_decayed`  → nova, ponderirana udaljenošću
--   `cumulative_opportunity`          → stara, brojila je samo sadržaje
--
-- ⚠ ZA PODATKE IZRAČUNATE DO 21. 9. 2026. TA RAZLIKA NE VRIJEDI. C# je naziv
--    promijenio odmah, a `precompute.py` je nastavio pisati stari — pa hex iz
--    tog razdoblja nosi `cumulative_opportunity` iako radi po novoj formuli.
--    Ime je usklađeno naknadno; od prvog sljedećeg izračuna stupac je
--    pouzdan pokazatelj, a do tada odgovara upit 3.
--
-- Ako naziv JEST stari nakon novog izračuna, najčešći uzrok je da konzolna
-- naredba pokreće kopiju iz `site-packages`, a ne izvor:
--
--   cd Proj/backend/Scripts/hex_scores
--   .venv/Scripts/Activate.ps1
--   pip install -e .
--   python -c "import precompute, inspect; print(inspect.getsourcefile(precompute))"
--
-- Ispisana putanja mora biti ona u repozitoriju.
-- ═══════════════════════════════════════════════════════════════════════════
