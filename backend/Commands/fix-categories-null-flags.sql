-- ═══════════════════════════════════════════════════════════════════════════
-- HITNO: NULL U OBVEZNIM STUPCIMA KATEGORIJA RUŠI UČITAVANJE SVIH KATEGORIJA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Simptom (izvještaj Korajca 37, 28. 9. 2026.): tablica 1.4 ispisuje nazive
-- TABLICA („POI_fresh", „Kindergarden", „Bus_station_zet") umjesto kategorija,
-- s istim brojkama u svakom retku.
--
-- Uzrok (log backenda):
--     System.InvalidCastException: Column 'OnlyCountWhenContainsLocation' is null.
--     Failed to load categories for config response
-- EF model ima te stupce kao `bool`/`double` (ne nullable). Jedan NULL redak =
-- cijeli upit na "Categories" puca → backend šalje CategoryName = naziv tablice,
-- a Manager/Details ne dobiju nijednu kategoriju.
--
-- NULL je unio `razdvoji-obrazovne-kategorije.sql`: INSERT četiriju obrazovnih
-- kategorija nije navodio OnlyCountWhenContainsLocation / UseAreaScoring /
-- PenalizeAbsence, a stupci nisu imali DEFAULT.
--
-- ŠTO RADI: popuni NULL-ove neutralnim vrijednostima, pa stupcima postavi
-- DEFAULT i NOT NULL — idući INSERT koji ih izostavi dobit će default umjesto
-- da ponovno sruši backend.

BEGIN;
SET LOCAL search_path TO public;

-- 1. Popuni postojeće NULL-ove (false = ponašanje kao da zastavica nije uključena;
--    težine 1 = iste vrijednosti koje je upisivao razdvoji-obrazovne-kategorije.sql).
UPDATE public."Categories" SET "OnlyCountWhenContainsLocation" = false WHERE "OnlyCountWhenContainsLocation" IS NULL;
UPDATE public."Categories" SET "UseAreaScoring"                = false WHERE "UseAreaScoring"                IS NULL;
UPDATE public."Categories" SET "PenalizeAbsence"               = false WHERE "PenalizeAbsence"               IS NULL;
UPDATE public."Categories" SET "IsNegative"                    = false WHERE "IsNegative"                    IS NULL;
UPDATE public."Categories" SET "DefaultWeight"                 = 1     WHERE "DefaultWeight"                 IS NULL;
UPDATE public."Categories" SET "CountWeight"                   = 1     WHERE "CountWeight"                   IS NULL;
UPDATE public."Categories" SET "DistanceWeight"                = 1     WHERE "DistanceWeight"                IS NULL;
UPDATE public."Categories" SET "NoPresentWeight"               = 1     WHERE "NoPresentWeight"               IS NULL;

-- 2. Da se ne ponovi.
ALTER TABLE public."Categories" ALTER COLUMN "OnlyCountWhenContainsLocation" SET DEFAULT false;
ALTER TABLE public."Categories" ALTER COLUMN "UseAreaScoring"                SET DEFAULT false;
ALTER TABLE public."Categories" ALTER COLUMN "PenalizeAbsence"               SET DEFAULT false;
ALTER TABLE public."Categories" ALTER COLUMN "IsNegative"                    SET DEFAULT false;
ALTER TABLE public."Categories" ALTER COLUMN "DefaultWeight"                 SET DEFAULT 1;
ALTER TABLE public."Categories" ALTER COLUMN "CountWeight"                   SET DEFAULT 1;
ALTER TABLE public."Categories" ALTER COLUMN "DistanceWeight"                SET DEFAULT 1;
ALTER TABLE public."Categories" ALTER COLUMN "NoPresentWeight"               SET DEFAULT 1;

ALTER TABLE public."Categories" ALTER COLUMN "OnlyCountWhenContainsLocation" SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "UseAreaScoring"                SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "PenalizeAbsence"               SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "IsNegative"                    SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "DefaultWeight"                 SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "CountWeight"                   SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "DistanceWeight"                SET NOT NULL;
ALTER TABLE public."Categories" ALTER COLUMN "NoPresentWeight"               SET NOT NULL;

-- ═══ SAMOPROVJERA — puca, ne izvještava ═══════════════════════════════════
DO $verify$
DECLARE
    nullable text;
BEGIN
    SELECT string_agg(column_name, ', ') INTO nullable
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Categories'
       AND column_name IN ('OnlyCountWhenContainsLocation', 'UseAreaScoring', 'PenalizeAbsence',
                           'IsNegative', 'DefaultWeight', 'CountWeight', 'DistanceWeight', 'NoPresentWeight')
       AND is_nullable = 'YES';
    IF nullable IS NOT NULL THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: stupci i dalje dopuštaju NULL: %', nullable;
    END IF;
END
$verify$;

COMMIT;
