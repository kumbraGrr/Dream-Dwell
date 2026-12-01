-- ═══════════════════════════════════════════════════════════════════════════
-- PlannedProjectSources.ReportRadiusMeters + ReportCitation — faza D
-- (PLAN-planned-projects.md §8 i §10: planirani zahvati u izvještaju)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ŠTO: dva stupca na "PlannedProjectSources", oba se uređuju u Manageru →
--      „Izvori projekata" → Uredi:
--
--   "ReportRadiusMeters" integer NOT NULL DEFAULT 1000
--        Do koje udaljenosti od lokacije PRIHVAĆENI kandidati ovog izvora
--        ulaze u izvještaj (blok „Planirani gradski zahvati u blizini", ključ
--        sekcije `planned_projects`).
--
--   "ReportCitation" text NULL
--        Kako se izvor navodi uz SVAKU stavku u izvještaju, npr.
--        „Kapitalna ulaganja Grada Zagreba 2024.". NULL = koristi "Name".
--
-- ZAŠTO PO IZVORU, A NE KONSTANTA U KODU: izvori su različite naravi —
--      kapitalna ulaganja u društvene objekte (vrtić 2 km dalje kupcu ne
--      znači ništa) naspram natječaja ili budućeg prometnog sloja (faza F),
--      gdje je relevantan doseg veći. A "Name" je operaterska etiketa
--      („Kapitalna ulaganja 2024."), dok izvještaj mora reći ČIJA su to
--      ulaganja — što je tekst za drugi grad drukčiji, dakle podatak.
--
-- ŠTO SE NE MIJENJA: ocjena lokacije. Blok je informativan (faza D); u
--      scoring planirani projekti ulaze tek s fazom E.
--
-- IDEMPOTENTNO: smije se pokrenuti dvaput. Navod izvora se postavlja SAMO
--      gdje je još NULL — drugi prolaz ne poništava operaterovu izmjenu.
--
-- REDOSLIJED: pokreni PRIJE deploya backenda. EF upisuje oba stupca u svaki
--      SELECT nad "PlannedProjectSources"; bez njih Manager tab „Izvori
--      projekata" i blok u izvještaju padaju s
--      `42703 column p.ReportRadiusMeters does not exist`.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL search_path TO public;

ALTER TABLE public."PlannedProjectSources"
    ADD COLUMN IF NOT EXISTS "ReportRadiusMeters" integer NOT NULL DEFAULT 1000;

ALTER TABLE public."PlannedProjectSources"
    ADD COLUMN IF NOT EXISTS "ReportCitation" text;

-- Granice su zdrav razum, ne politika: ispod 50 m blok bi bio uvijek prazan,
-- iznad 5 km „u blizini" više ne znači ništa, a upit postaje skup. Kontroler
-- odbija iste vrijednosti s porukom; ovo je brava za ručni UPDATE.
ALTER TABLE public."PlannedProjectSources"
    DROP CONSTRAINT IF EXISTS "CK_PlannedProjectSources_ReportRadiusMeters";
ALTER TABLE public."PlannedProjectSources"
    ADD CONSTRAINT "CK_PlannedProjectSources_ReportRadiusMeters"
    CHECK ("ReportRadiusMeters" BETWEEN 50 AND 5000);

COMMENT ON COLUMN public."PlannedProjectSources"."ReportRadiusMeters" IS
  'Do koje udaljenosti (m) prihvaćeni kandidati ovog izvora ulaze u izvještaj (faza D, informativno).';
COMMENT ON COLUMN public."PlannedProjectSources"."ReportCitation" IS
  'Navod izvora uz svaku stavku u izvještaju; NULL = Name. Zagreb seed, drugi grad mijenja.';

-- POČETNE VRIJEDNOSTI ZA ZAGREB (seed-plannedprojects-sources.sql, po "Name").
-- Drugi grad ima svoje izvore i svoj tekst — ondje se navod upisuje u Manageru.
-- Godina je u navodu jer je dio izvora (proračun te godine); izvor bez godine
-- u navodu dobije godinu u modelu izvještaja (v. utils/plannedProjects.js).
UPDATE public."PlannedProjectSources"
   SET "ReportCitation" = 'Kapitalna ulaganja Grada Zagreba 2024.'
 WHERE "Name" = 'Kapitalna ulaganja 2024.' AND "ReportCitation" IS NULL;

UPDATE public."PlannedProjectSources"
   SET "ReportCitation" = 'Kapitalna ulaganja Grada Zagreba 2023.'
 WHERE "Name" = 'Kapitalna ulaganja 2023.' AND "ReportCitation" IS NULL;

UPDATE public."PlannedProjectSources"
   SET "ReportCitation" = 'Javni arhitektonsko-urbanistički natječaji Grada Zagreba'
 WHERE "Name" = 'Javni natječaji' AND "ReportCitation" IS NULL;

-- Samoprovjera koja PUCA (skill sql-migration): oba stupca + brava.
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'PlannedProjectSources'
       AND column_name = 'ReportRadiusMeters' AND is_nullable = 'NO'
  ) THEN
    RAISE EXCEPTION 'Migracija nije primijenjena: nedostaje PlannedProjectSources.ReportRadiusMeters (baza=%)', current_database();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'PlannedProjectSources'
       AND column_name = 'ReportCitation'
  ) THEN
    RAISE EXCEPTION 'Migracija nije primijenjena: nedostaje PlannedProjectSources.ReportCitation (baza=%)', current_database();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'CK_PlannedProjectSources_ReportRadiusMeters'
  ) THEN
    RAISE EXCEPTION 'Migracija nije primijenjena: nedostaje CK_PlannedProjectSources_ReportRadiusMeters (baza=%)', current_database();
  END IF;

  RAISE NOTICE 'OK — ReportRadiusMeters i ReportCitation postoje u bazi "%".', current_database();
END
$verify$;

COMMIT;
