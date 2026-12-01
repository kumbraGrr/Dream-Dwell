-- ═══════════════════════════════════════════════════════════════════════════
-- JE LI NOVA VERZIJA HEXA UPOTREBLJIVA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Pokrenuti NAKON precomputea, PRIJE nego nova verzija ode u
-- produkciju (`ClientScoring:HexScoringVersion`).
--
-- Tri stvari mogu poći po zlu, a nijedna se ne vidi iz poruke precomputea:
--
--   1. OPSEG — mreža pokriva samo grad, pa županijske adrese nemaju ocjenu.
--   2. ZONE  — `hex_zone_ranks` nije popunjen, pa nema zonskog percentila ni
--              zonskog prosjeka (naslovni postotak izvještaja).
--   3. RASPON — sve ocjene iste ili prosjek pomaknut u nemoguće, što znači da
--              je kalibracija otišla u krivu stranu.
-- ═══════════════════════════════════════════════════════════════════════════

\pset pager off

\set VER '3.3'


-- ═══ 1. OPSEG: KOLIKO ĆELIJA I KAKAV PROSJEK ═══════════════════════════════
--
-- ⚠ ŠTO OČEKUJEŠ:
--   • ~533.000 ćelija (rezolucija 10)  → mreža pokriva ŽUPANIJU. TAKO TREBA.
--   • ~92.000 ćelija                   → samo bbox grada. Županijske adrese
--                                        tada nemaju ni ocjenu ni percentil —
--                                        pokreni ponovno BEZ `--area-key city_zagreb`.
--
-- Prosjek cijele mreže bit će nizak (oko 3/10) i to je uredu: mreža je
-- većinom neizgrađeno područje. Zato naslovni postotak u izvještaju NIJE
-- nad cijelom mrežom nego nad zonom (upit 2).

SELECT scoring_version, resolution, hex_count, avg_score, min_score, max_score, computed_at
FROM scoring_metadata
ORDER BY computed_at DESC
LIMIT 5;


-- ═══ 2. ZONE: BEZ OVOGA NEMA NASLOVNOG POSTOTKA ════════════════════════════
--
-- ⚠ Sve tri zone moraju imati redaka za novu verziju. `city_zagreb` mora biti
--    OSJETNO manji od `county_zagrebacka` — ako su jednaki, mreža ne izlazi
--    iz grada.
--
-- `prosjek_zone` je točno brojka koju izvještaj ispisuje uz percentil
-- („Prosječna ocjena te mreže je X/10"). Gradski prosjek mora biti VIŠI od
-- županijskog; ako nije, nešto je zamijenjeno.

SELECT
    zr.zone_key                                AS zona,
    count(*)                                   AS celija,
    ROUND(AVG(hs.total_score)::numeric, 2)     AS prosjek_zone,
    MIN(hs.total_score)                        AS min_ocjena,
    MAX(hs.total_score)                        AS max_ocjena
FROM hex_zone_ranks zr
JOIN hex_scores hs
  ON hs.h3_index        = zr.h3_index
 AND hs.resolution      = zr.resolution
 AND hs.scoring_version = zr.scoring_version
WHERE zr.scoring_version = :'VER'
GROUP BY zr.zone_key
ORDER BY celija DESC;


-- ═══ 3. UČINAK KALIBRACIJE: USPOREDBA S PRETHODNOM VERZIJOM ════════════════
--
-- ⚠ Očekuješ da je prosjek NIŽI nego prije. To je smisao kalibracije:
--    dva bankomata na 723 m više ne daju 10,0. Ako je prosjek ostao isti,
--    `precompute.py` je čitao stare `TopNPois` — dakle SQL kalibracije nije
--    prošao prije precomputea.

SELECT
    scoring_version,
    hex_count,
    avg_score,
    avg_score - LAG(avg_score) OVER (ORDER BY computed_at) AS razlika_od_prethodne
FROM scoring_metadata
ORDER BY computed_at DESC
LIMIT 4;


-- ═══ 4. KOLIKO IH JOŠ IMA 10,0 ═════════════════════════════════════════════
--
-- Prije kalibracije je maksimalna ocjena bila lako dostižna. Udio ćelija na
-- 9,5+ pokazuje je li ljestvica i dalje zasićena. Nekoliko postotaka je
-- očekivano (stvarna gradska središta); dvoznamenkasto znači da prag i dalje
-- pada prebrzo.

SELECT
    ROUND(100.0 * count(*) FILTER (WHERE total_score >= 9.5) / NULLIF(count(*), 0), 2) AS postotak_9_5_plus,
    ROUND(100.0 * count(*) FILTER (WHERE total_score >= 8.0) / NULLIF(count(*), 0), 2) AS postotak_8_plus,
    count(*) AS ukupno
FROM hex_scores
WHERE scoring_version = :'VER';


-- ═══════════════════════════════════════════════════════════════════════════
-- AKO SVA ČETIRI IZGLEDAJU DOBRO
-- ═══════════════════════════════════════════════════════════════════════════
-- `ClientScoring:HexScoringVersion` je već postavljen na 3.3 — preostaje
-- restart backenda da postavku pročita.
--
-- Povratak: 3.2 i 3.1 ostaju u bazi. Vraćanje je izmjena te jedne vrijednosti
-- i restart, bez ponovnog računanja.
--
-- ⚠ Već podijeljeni izvještaji su zamrznute snimke i ostaju na staroj ocjeni
--    bez obzira na sve ovo.
-- ═══════════════════════════════════════════════════════════════════════════
