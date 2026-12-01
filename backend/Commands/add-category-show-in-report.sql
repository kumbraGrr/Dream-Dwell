-- ═══════════════════════════════════════════════════════════════════════════
-- Categories.ShowInReport — prikazuje li se kategorija u izvještaju
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ŠTO: novi stupac "ShowInReport" (boolean, NOT NULL, ZADANO TRUE) na tablici
--      "Categories". Uređuje se u Manageru → Categories („Prikaži u izvještaju").
--
-- ZAŠTO: sporedne kategorije (smještaj, turizam, vjerski sadržaji, praonice,
--      noćni život) vlasnik je iz svakog izvještaja brisao ručno — iz trake
--      ocjena 4.1, iz „Najjače / Slabije kategorije" i iz prednosti/nedostataka.
--      Popis imena u kodu ne bi radio za drugi grad; zastavica radi.
--
-- ŠTO SE NE MIJENJA: ukupna ocjena. Kategorija i dalje ulazi u izračun —
--      skriva se samo iz prikaza (Word, PDF, web link).
--
-- IDEMPOTENTNO: smije se pokrenuti dvaput. Početne vrijednosti (FALSE za pet
--      kategorija niže) postavljaju se SAMO kad ova skripta stupac i doda —
--      drugi prolaz ne poništava ono što je operater u međuvremenu promijenio.
--      Ako je stupac već dodala EF migracija (AddShowInReportToCategories),
--      početne vrijednosti se ne postavljaju; tada pokreni blok na dnu
--      („RUČNO, AKO TREBA") ili ih ugasi u Manageru.
--
-- REDOSLIJED: pokreni PRIJE deploya backenda. EF stupac upisuje u svaki SELECT
--      nad "Categories"; bez stupca čitanje kategorija pada s
--      `42703 column c.ShowInReport does not exist` (isto kao PenalizeAbsence 30.8.).
-- ═══════════════════════════════════════════════════════════════════════════

SET LOCAL search_path TO public;

DO $migrate$
DECLARE
    column_existed boolean;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name   = 'Categories'
           AND column_name  = 'ShowInReport'
    ) INTO column_existed;

    ALTER TABLE public."Categories"
        ADD COLUMN IF NOT EXISTS "ShowInReport" boolean NOT NULL DEFAULT TRUE;

    IF NOT column_existed THEN
        -- POČETNE VRIJEDNOSTI ZA ZAGREBAČKU INSTALACIJU (Id-evi iz ove baze):
        --   11 Smještajne jedinice · 21 Turizam · 23 Vjerski sadržaji
        --   10 Praonica rublja     ·  7 Noćni život i zabava
        -- Drugi grad ima druge Id-eve — ondje se kategorije gase u Manageru.
        UPDATE public."Categories"
           SET "ShowInReport" = FALSE
         WHERE "Id" IN (7, 10, 11, 21, 23);
        RAISE NOTICE 'ShowInReport dodan; skrivene kategorije: %',
            (SELECT string_agg("Id" || ' ' || COALESCE("UserFriendlyName", "Name"), ', ' ORDER BY "Id")
               FROM public."Categories" WHERE "ShowInReport" = FALSE);
    ELSE
        RAISE NOTICE 'ShowInReport je već postojao — početne vrijednosti nisu mijenjane.';
    END IF;
END
$migrate$;

-- Samoprovjera: stupac postoji, NOT NULL, zadano TRUE. Puca, ne izvještava.
DO $verify$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema   = 'public'
           AND table_name     = 'Categories'
           AND column_name    = 'ShowInReport'
           AND is_nullable    = 'NO'
           AND column_default ILIKE 'true%'
    ) THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: nedostaje Categories.ShowInReport (boolean NOT NULL DEFAULT TRUE)';
    END IF;
END
$verify$;

-- ─── RUČNO, AKO TREBA ──────────────────────────────────────────────────────
-- Samo ako je stupac već postojao (EF migracija) a početne vrijednosti nisu
-- postavljene. Zagrebački Id-evi — provjeri nazive prije pokretanja:
--
--   SELECT "Id", "Name", "UserFriendlyName", "ShowInReport"
--     FROM public."Categories" WHERE "Id" IN (7, 10, 11, 21, 23);
--
--   UPDATE public."Categories" SET "ShowInReport" = FALSE
--    WHERE "Id" IN (7, 10, 11, 21, 23);
