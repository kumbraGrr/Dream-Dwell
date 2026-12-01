-- Sedam slojeva nad tablicom `Culture` — filtar po vrsti
-- ══════════════════════════════════════════════════════
--
-- ZAŠTO
-- ─────
-- Nad tablicom `Culture` stoji sedam konfiguracija, svaka nazvana po jednoj
-- vrsti sadržaja. Sve su vraćale SVIH 81 redaka, bajt po bajt — pa je
-- „Koncertna dvorana" imala 81 sadržaj umjesto 2, ocjenu 10,0/10 i završila kao
-- „Najizrazitija strana lokacije" u prodanom izvještaju.
--
-- Provjereno na živom odgovoru `get-points` (Ilica 100): stupac vrste je
-- popunjen i jednoznačan, bez višestrukih vrijednosti u polju:
--
--   GALERIJA                                 31
--   MUZEJI I ZBIRKE                          31
--   KAZALIŠTE                                 6
--   KINEMATOGRAFI                             4
--   KNJIŽNICA                                 4
--   CENTAR ZA KULTURU I NARODNO SVEUČILIŠTE   3
--   KONCERTNA DVORANA                         2
--                                          ────
--                                            81
--
-- Sedam vrijednosti, sedam slojeva, zbroj točno 81 — dakle slojevi su i
-- zamišljeni kao filtri nad istom tablicom.
--
-- DVA MOGUĆA UZROKA, I ZAŠTO OVA SKRIPTA POKRIVA SAMO JEDAN
-- ─────────────────────────────────────────────────────────
--   (1) `TypeValues` je prazan → nema po čemu filtrirati. TO RJEŠAVA OVA
--       SKRIPTA.
--   (2) `TypeValues` je popunjen, ali ga je kod preskakao jer konfiguracija ima
--       `OverridesGenericFclasses`. To je popravljeno u kodu
--       (`Core/Configuration/ConfigurationPointFilter.cs`) i NE treba ovu
--       skriptu.
--
-- Skripta je pisana da bude bezopasna u oba slučaja: dira SAMO retke kojima je
-- `TypeValues` prazan. Ako su popunjeni, ne mijenja ništa i to i kaže.
--
-- Idempotentno: sigurno je pokrenuti više puta.

BEGIN;

SET LOCAL search_path TO public;

-- ── 0. Što je zatečeno ───────────────────────────────────────────────────────
-- Pogledaj ispis prije nego nastaviš: ako `TypeValues` NIJE prazan, uzrok je
-- bio kod, a ne konfiguracija.
DO $before$
DECLARE r record;
BEGIN
    RAISE NOTICE 'Zatečeno stanje slojeva nad Culture:';
    FOR r IN
        SELECT "UserFriendlyName", "TypeColumn",
               coalesce(array_length("TypeValues", 1), 0) AS n_values,
               coalesce(array_length("OverridesGenericFclasses", 1), 0) AS n_overrides
        FROM "Configuration"
        WHERE "TableName" = 'Culture'
        ORDER BY "UserFriendlyName"
    LOOP
        RAISE NOTICE '  % | TypeColumn=% | TypeValues=% | Overrides=%',
            rpad(r."UserFriendlyName", 42), coalesce(r."TypeColumn", '(prazno)'),
            r.n_values, r.n_overrides;
    END LOOP;
END
$before$;

-- ── 1. Filtar po vrsti, samo ondje gdje ga nema ──────────────────────────────
-- Vrijednosti su PREPISANE iz podataka, ne izmišljene. Usporedba u kodu je
-- neosjetljiva na velika/mala slova, pa se piše kako stoji u bazi.
WITH mapping(ufn, tv) AS (
    VALUES
        ('Koncertna dvorana',                       'KONCERTNA DVORANA'),
        ('Muzeji i zbirke',                         'MUZEJI I ZBIRKE'),
        ('Kazališta',                               'KAZALIŠTE'),
        ('Galerija',                                'GALERIJA'),
        ('Kinematografi',                           'KINEMATOGRAFI'),
        ('Knjižnica',                               'KNJIŽNICA'),
        ('Centar za kulturu i narodno sveučilište', 'CENTAR ZA KULTURU I NARODNO SVEUČILIŠTE')
)
UPDATE "Configuration" c
SET "TypeValues" = ARRAY[m.tv]
FROM mapping m
WHERE c."TableName" = 'Culture'
  AND c."UserFriendlyName" = m.ufn
  -- SAMO prazni. Popunjen filtar je operaterska odluka i ne prepisuje se.
  AND coalesce(array_length(c."TypeValues", 1), 0) = 0;

-- Stupac vrste mora biti postavljen, inače filtar nema nad čime raditi.
-- Ime stupca se NE pogađa: uzima se ono koje već rabi bilo koji sloj nad istom
-- tablicom. Ako ga nijedan nema, skripta niže glasno pada.
UPDATE "Configuration" c
SET "TypeColumn" = (
        SELECT s."TypeColumn" FROM "Configuration" s
        WHERE s."TableName" = 'Culture'
          AND s."TypeColumn" IS NOT NULL AND s."TypeColumn" <> ''
        LIMIT 1
    )
WHERE c."TableName" = 'Culture'
  AND (c."TypeColumn" IS NULL OR c."TypeColumn" = '');

-- ── 2. Samoprovjera ──────────────────────────────────────────────────────────
DO $verify$
DECLARE
    v_bez_stupca int;
    v_bez_filtra int;
    v_ukupno     int;
BEGIN
    SELECT count(*) INTO v_ukupno FROM "Configuration" WHERE "TableName" = 'Culture';
    IF v_ukupno = 0 THEN
        RAISE EXCEPTION 'Nema nijedne konfiguracije nad Culture — pogrešna baza?';
    END IF;

    SELECT count(*) INTO v_bez_stupca FROM "Configuration"
    WHERE "TableName" = 'Culture' AND ("TypeColumn" IS NULL OR "TypeColumn" = '');
    IF v_bez_stupca > 0 THEN
        RAISE EXCEPTION
            '% slojeva nad Culture nema TypeColumn — filtar nema nad čime raditi. Upiši ga ručno.',
            v_bez_stupca;
    END IF;

    SELECT count(*) INTO v_bez_filtra FROM "Configuration"
    WHERE "TableName" = 'Culture' AND coalesce(array_length("TypeValues", 1), 0) = 0;
    IF v_bez_filtra > 0 THEN
        -- Sloj koji nije u mapiranju gore. Ne pada: možda je legitiman skupni
        -- sloj. Ali mora se vidjeti, jer takav i dalje vraća cijelu tablicu.
        RAISE WARNING
            '% slojeva nad Culture i dalje nema TypeValues — ti će vraćati SVE retke.',
            v_bez_filtra;
    END IF;

    RAISE NOTICE 'Culture: % slojeva, svi imaju TypeColumn.', v_ukupno;
END
$verify$;

COMMIT;

-- ── 3. Provjera nakon deploya backenda ───────────────────────────────────────
-- Očekivane brojke na Ilici 100 (zbroj mora ostati 81):
--
--   Galerija                                31
--   Muzeji i zbirke                         31
--   Kazališta                                6
--   Kinematografi                            4
--   Knjižnica                                4
--   Centar za kulturu i narodno sveučilište   3
--   Koncertna dvorana                        2
--
-- Ako i dalje svih sedam pokazuje 81, backend s popravkom nije deployan.
-- Ako neki pokazuje 0, vrijednost u `TypeValues` ne odgovara onome u tablici —
-- provjeri: SELECT DISTINCT <TypeColumn> FROM "Culture";
