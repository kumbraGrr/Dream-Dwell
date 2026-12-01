-- ═══════════════════════════════════════════════════════════════════════════
-- JE LI 7,9 VRIJEDNOST IZ hex_scores?
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT ni proširenje.
-- Stupci prepisani iz `H3ScoreService.GetByCoordinatesAsync` (redak 198), ne
-- pretpostavljeni.
--
-- ZAŠTO
-- ─────
-- Gospodska 32 daje 7,9 u analizi i 4,70 na ekranu za ugađanje. Provjereno je:
--   • oba puta su deployana (slika frontenda novija od izmjena, CSS hash se
--     poklapa, kontejner backenda ima `"LocationScoreSource": "Hybrid"`);
--   • tuner doista koristi znanstveni model — `ScoreTuner` šalje
--     `{ source: 'api' }`, a `calculateScoresFromData` tu opciju poštuje;
--   • `hybrid` od 6. 9. uzima ukupnu ocjenu iz API-ja, a iz hexa samo
--     percentile.
--
-- Ostaje pitanje na koje kod ne može odgovoriti: **je li 7,9 upravo hexov broj?**
--
--   AKO JEST → analiza i dalje čita hex, a to znači da u pregledniku postoji
--   lokalni odabir izvora. `scoringConfig.js` mu daje PREDNOST nad
--   konfiguracijom sa servera (localStorage > env > appsettings), pa deploy na
--   njega ne utječe. Rješenje je tada u pregledniku, ne u kodu — v. dno.
--
--   AKO NIJE → razlika je u ULAZU (koji POI-ji stižu do izračuna). Tada je
--   mjerodavna dijagnostika uz prikvačenu lokaciju u tuneru („N grupa · N
--   sadržaja · N poligona · N kategorija u ocjeni") i razrada „Zašto ova
--   ocjena?".

\pset pager off


-- ═══ 1. NAJBLIŽI HEX OKO GOSPODSKE 32 ══════════════════════════════════════
-- ⚠ Koordinate su približne. Zamijeni ih onima koje tuner ispisuje uz
--    prikvačenu lokaciju, da se uspoređuje ista točka.
-- Traže se SVE verzije i rezolucije, ne samo konfigurirana — ako se ocjena
-- poklopi s nekom drugom verzijom, to je samo po sebi nalaz.

SELECT
    h.scoring_version,
    h.resolution,
    h.total_score,
    h.percentile_rank,
    h.computed_at,
    round((
        (h.center_lat - 45.8010) * (h.center_lat - 45.8010)
      + (h.center_lon - 15.9490) * (h.center_lon - 15.9490)
    )::numeric, 8) AS kvadrat_odstupanja
FROM hex_scores h
WHERE h.center_lat BETWEEN 45.8010 - 0.01 AND 45.8010 + 0.01
  AND h.center_lon BETWEEN 15.9490 - 0.01 AND 15.9490 + 0.01
ORDER BY kvadrat_odstupanja
LIMIT 10;


-- ═══ 2. KOJE VERZIJE I REZOLUCIJE UOPĆE POSTOJE ════════════════════════════
-- `appsettings.json` traži resolution 10 i scoring_version 1.1. Ako toga u
-- tablici nema, hex put vraća 404 — a tada 7,9 sigurno NE dolazi iz hexa.

SELECT
    scoring_version,
    resolution,
    count(*)                                AS redaka,
    round(avg(total_score)::numeric, 2)     AS prosjecna_ocjena,
    round(min(total_score)::numeric, 2)     AS najniza,
    round(max(total_score)::numeric, 2)     AS najvisa,
    max(computed_at)                        AS zadnji_izracun
FROM hex_scores
GROUP BY scoring_version, resolution
ORDER BY scoring_version, resolution;


-- ═══════════════════════════════════════════════════════════════════════════
-- AKO SE 7,9 POKLOPI S HEXOM
-- ═══════════════════════════════════════════════════════════════════════════
-- Onda preglednik ima spremljen odabir izvora. Otvori konzolu na app.mapzez.com
-- i pokreni:
--
--     localStorage.getItem('dreamdwell.locationScoreSource')
--
-- Ako vrati "hex" (ili bilo što osim null), obriši ga i osvježi stranicu:
--
--     localStorage.removeItem('dreamdwell.locationScoreSource')
--
-- Taj ključ postavlja birač izvora u `ScoreResults` („⚙ Važnost" panel), pa je
-- dovoljno da ga je netko jednom prebacio da deploy nikad ne dođe do izražaja.
-- ═══════════════════════════════════════════════════════════════════════════
