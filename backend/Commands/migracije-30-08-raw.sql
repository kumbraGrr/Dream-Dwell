-- ╔═══════════════════════════════════════════════════════════════════════════╗
-- ║  MIGRACIJE 30. 8. 2026. — RAW SQL                                         ║
-- ╚═══════════════════════════════════════════════════════════════════════════╝
--
-- Isti DDL kao u dvije EF migracije, bez `dotnet ef`:
--
--   20260830120000_AddPenalizeAbsenceToCategories
--   20260830130000_AddAnalyticsColumnsToCustomerAnalysisLog
--
-- SVE JE IDEMPOTENTNO — pokretanje dvaput ne mijenja ništa i ne puca.
-- Sve je u JEDNOJ transakciji: u PostgreSQL-u je i DDL transakcijski, pa ili
-- prođe sve ili ništa. Provjere na kraju rade `RAISE EXCEPTION`, što samo po
-- sebi ruši transakciju — dakle ne može ostati polovično stanje.
--
-- NIŠTA SE NE MIJENJA U PONAŠANJU. Oba nova ponašanja su ugašena zadanim
-- vrijednostima:
--   • `PenalizeAbsence` = FALSE  → ocjene ostaju iste do tvoje odluke;
--   • `Outcome` = 'ok', `Charged` = TRUE za postojeće retke — a to je za njih
--     točno, jer su se dosad zapisivale samo uspješne analize.
--
-- POKRENI PA RESTARTAJ BACKEND (EF drži keširan model i planove upita).
--
-- ┌───────────────────────────────────────────────────────────────────────────┐
-- │ psql -h HOST -U USER -d DreamDwell -f migracije-30-08-raw.sql             │
-- └───────────────────────────────────────────────────────────────────────────┘

\set ON_ERROR_STOP on
\pset pager off
\timing on


-- ═══════════════════════════════════════════════════════════════════════════
-- PRIJE: što je već tu, a što nedostaje
-- ═══════════════════════════════════════════════════════════════════════════
\echo ''
\echo '═══ STANJE PRIJE ═══'

SELECT t.tablica, t.stupac,
       CASE WHEN c.column_name IS NULL THEN 'nedostaje — dodat će se'
            ELSE 'već postoji — preskače se' END AS stanje
FROM (VALUES
        ('Categories',          'PenalizeAbsence'),
        ('CustomerAnalysisLog', 'RawQuery'),
        ('CustomerAnalysisLog', 'Outcome'),
        ('CustomerAnalysisLog', 'Charged')
     ) AS t(tablica, stupac)
LEFT JOIN information_schema.columns c
       ON c.table_name = t.tablica AND c.column_name = t.stupac
ORDER BY t.tablica, t.stupac;

\echo ''


BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) Categories.PenalizeAbsence
--    (20260830120000_AddPenalizeAbsenceToCategories)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Kategorija bez ijednog sadržaja u krugu dosad je ISPADALA iz ocjene, pa je
-- izbacivanje niske ocjene PODIZALO ponderirani prosjek: lokacija bez tržnice
-- ocjenjivala se bolje od one s tržnicom. Sa zastavicom takva kategorija smije
-- ući u prosjek kao kazna — ali samo ako je operater to uključio.
--
-- ZADANO FALSE JE NAMJERNO: uključiti kaznu je proizvodna odluka („je li
-- nedostatak škole nalaz o lokaciji?"), ne tehnička. Ide po kategoriji, iz
-- Managera. Do tada se nijedna ocjena ne mijenja.

ALTER TABLE "Categories"
    ADD COLUMN IF NOT EXISTS "PenalizeAbsence" boolean NOT NULL DEFAULT FALSE;


-- ═══════════════════════════════════════════════════════════════════════════
-- 2) CustomerAnalysisLog — analitika pretraga
--    (20260830130000_AddAnalyticsColumnsToCustomerAnalysisLog)
-- ═══════════════════════════════════════════════════════════════════════════

-- Doslovno ono što je kupac UPISAO, prije geokodiranja („ilica 5 zg").
-- Postojeći retci ostaju NULL: za povijest ne znamo što je bilo upisano i ne
-- izmišljamo. Prazno ≠ nepoznato.
ALTER TABLE "CustomerAnalysisLog"
    ADD COLUMN IF NOT EXISTS "RawQuery" text NULL;

-- ok / not_found / invalid. Tekst, ne bool: treća vrijednost se uvijek
-- pojavi, a `IsSuccess` se tada ne da proširiti bez migracije.
ALTER TABLE "CustomerAnalysisLog"
    ADD COLUMN IF NOT EXISTS "Outcome" text NOT NULL DEFAULT 'ok';

-- Je li pokušaj POTROŠIO analizu iz kvote. Bez ovog stupca su „iskoristio 40
-- analiza" i „40 puta pokušao" isti zapis — a to su vrlo različite priče kad
-- se kupac javi da mu je kvota nestala.
ALTER TABLE "CustomerAnalysisLog"
    ADD COLUMN IF NOT EXISTS "Charged" boolean NOT NULL DEFAULT TRUE;


-- ── Jedinstvenost propusnice: puni unique → DJELOMIČNI ─────────────────────
--
-- ZAŠTO: neuspjela pretraga se sada zapisuje s `AnalysisId = Guid.Empty`
-- (nema propusnice — analiza nije ni počela). Uz PUNI unique indeks DRUGI
-- neuspjeli pokušaj sruši INSERT s duplikatom. Jedinstvenost PRAVIH
-- propusnica ostaje netaknuta.
--
-- ⚠ Ovaj blok gleda i mogućnost da je jedinstvenost napravljena kao
--   CONSTRAINT, a ne kao goli indeks — tablicu je izvorno stvarala ručna
--   skripta, pa ne pretpostavljamo koji je oblik. Na constraint `DROP INDEX`
--   ne radi; mora ići `ALTER TABLE ... DROP CONSTRAINT`.

DO $$
DECLARE
    v_constraint text;
    v_dupes      bigint;
BEGIN
    -- Ako ima duplikata praznog GUID-a, novi indeks se ne bi ni stvorio.
    -- Provjeri prije nego išta rušimo, da poruka bude jasna.
    SELECT count(*) INTO v_dupes
    FROM (
        SELECT "AnalysisId"
        FROM "CustomerAnalysisLog"
        WHERE "AnalysisId" <> '00000000-0000-0000-0000-000000000000'
        GROUP BY "AnalysisId"
        HAVING count(*) > 1
    ) d;

    IF v_dupes > 0 THEN
        RAISE EXCEPTION
            'Postoji % pravih AnalysisId vrijednosti u više redaka — indeks se ne može stvoriti. Očisti duplikate pa pokreni ponovno.',
            v_dupes;
    END IF;

    SELECT con.conname INTO v_constraint
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'CustomerAnalysisLog'
      AND con.contype IN ('u', 'p')
      AND con.conname = 'IX_CustomerAnalysisLog_AnalysisId';

    IF v_constraint IS NOT NULL THEN
        EXECUTE format(
            'ALTER TABLE "CustomerAnalysisLog" DROP CONSTRAINT %I', v_constraint);
        RAISE NOTICE 'Uklonjen CONSTRAINT %', v_constraint;
    ELSE
        DROP INDEX IF EXISTS "IX_CustomerAnalysisLog_AnalysisId";
        RAISE NOTICE 'Uklonjen indeks IX_CustomerAnalysisLog_AnalysisId (ako ga je bilo)';
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "IX_CustomerAnalysisLog_AnalysisId"
    ON "CustomerAnalysisLog" ("AnalysisId")
 WHERE "AnalysisId" <> '00000000-0000-0000-0000-000000000000';


-- ═══════════════════════════════════════════════════════════════════════════
-- 3) EF-ova povijest migracija
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Kad DDL ide rukom, EF ne zna da je odrađen. Bez ovoga bi ga prvi
-- `dotnet ef database update` pokušao primijeniti ponovno. To bi i prošlo
-- (sve gore je `IF NOT EXISTS`), ali bi indeks bespotrebno pao i digao se —
-- pa je urednije upisati mu u dnevnik.
--
-- Preskače se ako tablice povijesti nema (projekt koji se nikad nije migrirao
-- kroz EF).

DO $$
BEGIN
    IF to_regclass('"__EFMigrationsHistory"') IS NULL THEN
        RAISE NOTICE '__EFMigrationsHistory ne postoji — preskačem upis povijesti.';
        RETURN;
    END IF;

    INSERT INTO "__EFMigrationsHistory" ("MigrationId", "ProductVersion")
    VALUES ('20260830120000_AddPenalizeAbsenceToCategories',        '8.0.2'),
           ('20260830130000_AddAnalyticsColumnsToCustomerAnalysisLog', '8.0.2')
    ON CONFLICT ("MigrationId") DO NOTHING;

    RAISE NOTICE 'Povijest migracija dopunjena.';
END $$;


-- ═══════════════════════════════════════════════════════════════════════════
-- PROVJERA — pada transakciju ako išta nije na mjestu
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
    v_missing text;
BEGIN
    SELECT string_agg(t.tablica || '.' || t.stupac, ', ')
      INTO v_missing
    FROM (VALUES
            ('Categories',          'PenalizeAbsence'),
            ('CustomerAnalysisLog', 'RawQuery'),
            ('CustomerAnalysisLog', 'Outcome'),
            ('CustomerAnalysisLog', 'Charged')
         ) AS t(tablica, stupac)
    WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.columns c
        WHERE c.table_name = t.tablica AND c.column_name = t.stupac);

    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'Nedostaju stupci: % — pogledaj grešku iznad.', v_missing;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE tablename = 'CustomerAnalysisLog'
          AND indexname = 'IX_CustomerAnalysisLog_AnalysisId'
          AND indexdef ILIKE '%WHERE%'
    ) THEN
        RAISE EXCEPTION
            'IX_CustomerAnalysisLog_AnalysisId nije djelomičan — drugi neuspjeli pokušaj bi rušio zapis.';
    END IF;

    RAISE NOTICE 'OK — svi stupci na mjestu, indeks je djelomičan.';
END $$;

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- POSLIJE
-- ═══════════════════════════════════════════════════════════════════════════
\echo ''
\echo '═══ STANJE POSLIJE ═══'

SELECT c.table_name AS tablica, c.column_name AS stupac,
       c.data_type AS tip, c.column_default AS zadano, c.is_nullable AS "null?"
FROM information_schema.columns c
WHERE (c.table_name = 'Categories'          AND c.column_name = 'PenalizeAbsence')
   OR (c.table_name = 'CustomerAnalysisLog' AND c.column_name IN ('RawQuery','Outcome','Charged'))
ORDER BY c.table_name, c.column_name;

\echo ''
SELECT indexname AS indeks, indexdef AS definicija
FROM pg_indexes
WHERE tablename = 'CustomerAnalysisLog'
ORDER BY indexname;

\echo ''
\echo 'Koliko kategorija kažnjava odsutnost (očekivano 0 — dok ne odlučiš):'
SELECT count(*) FILTER (WHERE "PenalizeAbsence") AS kaznjava,
       count(*)                                  AS ukupno
FROM "Categories";

\echo ''
\echo '→ RESTARTAJ BACKEND. Zatim otvori jednu analizu i provjeri ekran.'
\echo ''
