-- Kupčevi pristupni tokeni za /analiza (faza A).
--
-- ZAŠTO
-- ─────
-- Treći prikaz proizvoda: krajnji kupac dobiva link, sam traži adresu i vidi
-- rezultat na ekranu bez uređivanja. Nema računa ni prijave — token JE
-- vjerodajnica. Detalji u PLAN-customer-portal.md.
--
-- ŠTO OVDJE TREBA PRIMIJETITI
-- ───────────────────────────
-- 1. Čuva se SAMO sažetak tokena. Dump baze ne smije nikome dati upotrebljiv
--    link. Plaintext postoji točno jednom — u odgovoru na izdavanje.
-- 2. `SectionOverride` smije samo SUZITI globalnu konfiguraciju sekcija, nikad
--    je proširiti. Presjek, ne unija. Bez tog pravila token zaobilazi Manager.
-- 3. `MaxAnalyses` je po tokenu; zadana vrijednost dolazi iz konfiguracije
--    (`Customer:DefaultMaxAnalyses`), ne iz koda.
-- 4. `AllowPdfExport` je pravo po kupcu. Ispis mora proći kroz istu bravu kao
--    ekran — inače je to rupa kroz koju izlazi sve što je sakriveno.
--
-- Idempotentno: sigurno je pokrenuti više puta.

BEGIN;

-- Pin the schema. Bez ovoga skripta gađa ono što pozivatelj slučajno ima u
-- search_path, samoprovjera na dnu prođe nad krivom shemom, a aplikacija ne
-- vidi tablice. (Ista zamka kao kod add-plannedprojects-tables.sql.)
SET LOCAL search_path TO public;

-- gen_random_uuid() je ugrađen od PG13; na starijem treba pgcrypto.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tokeni
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "CustomerAccessTokens" (
    "Id"              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- SHA-256 sažetak (hex, 64 znaka). NIKAD plaintext.
    "TokenHash"       text        NOT NULL,
    "Label"           text        NOT NULL DEFAULT '',
    "CreatedAt"       timestamptz NOT NULL DEFAULT now(),
    "CreatedBy"       text        NULL,
    "ExpiresAt"       timestamptz NULL,          -- NULL = bez isteka
    "MaxAnalyses"     integer     NULL,          -- NULL = bez ograničenja
    "UsedAnalyses"    integer     NOT NULL DEFAULT 0,
    "IsRevoked"       boolean     NOT NULL DEFAULT false,
    -- {"market_prices": false, ...}. Samo suženje globalne konfiguracije.
    "SectionOverride" jsonb       NULL,
    "AllowPdfExport"  boolean     NOT NULL DEFAULT false,
    "LastUsedAt"      timestamptz NULL,
    "Notes"           text        NULL
);

-- Kolone se dodaju pojedinačno da migracija radi i nad tablicom iz ranije
-- verzije ovog skripta.
ALTER TABLE "CustomerAccessTokens" ADD COLUMN IF NOT EXISTS "CreatedBy"       text NULL;
ALTER TABLE "CustomerAccessTokens" ADD COLUMN IF NOT EXISTS "AllowPdfExport"  boolean NOT NULL DEFAULT false;
ALTER TABLE "CustomerAccessTokens" ADD COLUMN IF NOT EXISTS "SectionOverride" jsonb NULL;
ALTER TABLE "CustomerAccessTokens" ADD COLUMN IF NOT EXISTS "Notes"           text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "IX_CustomerAccessTokens_TokenHash"
    ON "CustomerAccessTokens" ("TokenHash");

-- Popis u Manageru je „najnoviji prvo".
CREATE INDEX IF NOT EXISTS "IX_CustomerAccessTokens_CreatedAt"
    ON "CustomerAccessTokens" ("CreatedAt" DESC);

-- Negativna kvota ili potrošnja veća od dopuštene znači da je negdje pukao
-- inkrement; bolje da baza odbije nego da se tiho podijeli besplatan pristup.
DO $ck$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'CK_CustomerAccessTokens_Counts'
    ) THEN
        ALTER TABLE "CustomerAccessTokens"
            ADD CONSTRAINT "CK_CustomerAccessTokens_Counts"
            CHECK ("UsedAnalyses" >= 0 AND ("MaxAnalyses" IS NULL OR "MaxAnalyses" >= 0));
    END IF;
END
$ck$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Evidencija analiza
--
-- Dvostruka uloga: bez nje se zloupotreba ne može ni primijetiti ni dokazati,
-- a `AnalysisId` je ujedno propusnica za podatkovne pozive — veže dohvat na
-- jednu lokaciju i na 15 minuta.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "CustomerAnalysisLog" (
    "Id"           bigserial PRIMARY KEY,
    "TokenId"      uuid        NOT NULL
        REFERENCES "CustomerAccessTokens"("Id") ON DELETE CASCADE,
    "AnalysisId"   uuid        NOT NULL,
    "Address"      text        NULL,
    "Latitude"     double precision NULL,
    "Longitude"    double precision NULL,
    "RequestedAt"  timestamptz NOT NULL DEFAULT now(),
    "ClientIp"     text        NULL
);

CREATE INDEX IF NOT EXISTS "IX_CustomerAnalysisLog_TokenId_RequestedAt"
    ON "CustomerAnalysisLog" ("TokenId", "RequestedAt" DESC);

-- Svaki podatkovni poziv kupca traži po AnalysisId — mora biti jedinstven i brz.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_CustomerAnalysisLog_AnalysisId"
    ON "CustomerAnalysisLog" ("AnalysisId");

-- ─────────────────────────────────────────────────────────────────────────────
-- Samoprovjera — skripta mora glasno pasti ako nešto nije sjelo.
-- ─────────────────────────────────────────────────────────────────────────────

DO $verify$
DECLARE
    missing text;
BEGIN
    SELECT string_agg(t, ', ') INTO missing
    FROM (VALUES ('CustomerAccessTokens'), ('CustomerAnalysisLog')) AS v(t)
    WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = v.t
    );

    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'Migracija nije prošla: nedostaju tablice % (baza=%)',
            missing, current_database();
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'CustomerAccessTokens'
          AND column_name = 'AllowPdfExport'
    ) THEN
        RAISE EXCEPTION 'Migracija nije prošla: nema stupca AllowPdfExport (baza=%)',
            current_database();
    END IF;

    RAISE NOTICE 'CustomerAccessTokens i CustomerAnalysisLog spremni (baza=%).',
        current_database();
END
$verify$;

COMMIT;
