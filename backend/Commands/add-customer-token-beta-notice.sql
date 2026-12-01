-- Pristupni linkovi: obavijest „beta verzija" PO LINKU.
--
-- ZAŠTO PO LINKU, A NE GLOBALNO
-- ─────────────────────────────
-- Alat se prvo pokazuje ljudima koji znaju da gledaju ranu verziju (npr.
-- direktor agencije koji ga isprobava). Kupci koji kasnije plaćaju ne smiju
-- dobiti istu ogradu — pa je to pravo LINKA, kao i "AllowPdfExport".
--
-- Tekst obavijesti NIJE ovdje. Stoji u konfiguraciji (Customer:BetaNoticeText),
-- jer se formulacija mijenja bez migracije.
--
-- Postojeći linkovi dobivaju FALSE: ograda koju nitko nije uključio ne smije se
-- pojaviti sama.
--
-- ⚠ REDOSLIJED: pokreni OVO PRIJE rebuilda backenda. EF čita cijeli redak, pa
-- svaki upit koji učitava "CustomerAccessTokens" bez ovog stupca pada s
-- 42703 (column does not exist).
--
-- Pravilo 7: uz ovu skriptu postoje i EF migracija
-- (Infrastructure/Migrations/20260910120000_AddShowBetaNoticeToCustomerAccessTokens.cs)
-- i unos u DreamDwellContextModelSnapshot.cs. Aplikacija se NE migrira sama.
--
-- Idempotentno: sigurno je pokrenuti više puta.

BEGIN;

SET LOCAL search_path TO public;

-- NOT NULL + DEFAULT u istoj naredbi: Postgres postojećim redcima upiše FALSE,
-- pa nema zasebnog backfilla ni prozora u kojem bi stupac bio NULL.
ALTER TABLE public."CustomerAccessTokens"
    ADD COLUMN IF NOT EXISTS "ShowBetaNotice" boolean NOT NULL DEFAULT FALSE;

-- Samoprovjera: puca, ne izvještava.
DO $verify$
DECLARE
    v_nullable text;
    v_default  text;
BEGIN
    SELECT is_nullable, column_default
      INTO v_nullable, v_default
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'CustomerAccessTokens'
       AND column_name  = 'ShowBetaNotice';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: nema stupca ShowBetaNotice (baza=%)',
            current_database();
    END IF;

    IF v_nullable <> 'NO' THEN
        RAISE EXCEPTION 'ShowBetaNotice postoji, ali dopušta NULL (baza=%)', current_database();
    END IF;

    IF v_default IS NULL OR lower(v_default) NOT LIKE 'false%' THEN
        RAISE EXCEPTION 'ShowBetaNotice postoji, ali zadana vrijednost nije FALSE nego % (baza=%)',
            coalesce(v_default, 'NULL'), current_database();
    END IF;

    IF EXISTS (SELECT 1 FROM public."CustomerAccessTokens" WHERE "ShowBetaNotice" IS NULL) THEN
        RAISE EXCEPTION 'ShowBetaNotice ima NULL redaka (baza=%)', current_database();
    END IF;
END
$verify$;

COMMIT;
