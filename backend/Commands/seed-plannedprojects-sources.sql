-- Seed PlannedProjectSources — three ArcGIS FeatureServers of the City of Zagreb,
-- verified 9. 8. 2026. (PLAN-planned-projects.md §6a).
--
-- ⚠️ These are STARTING VALUES FOR ZAGREB. Another city replaces these rows —
--    that is the whole point of FieldMapping/CategoryMapping living in the
--    table and not in code (skill config-over-code).
--
-- Idempotent: re-running adds nothing once the (Name) rows exist. We key on
-- Name so an operator editing a mapping in the Manager is not overwritten.

BEGIN;
SET LOCAL search_path TO public;

-- ── 1. Kapitalna ulaganja 2024. ──────────────────────────────────────────────
-- 161 records. Fields: Vrsta_objekta, naziv, Adresa, Opis_radova, plan24 (EUR),
-- plus point geometry. Geometry arrives in SRID 3765, so we ask outSR=4326.
INSERT INTO public."PlannedProjectSources" (
  "Name", "SourceType", "Url", "QueryParams", "FieldMapping",
  "CategoryMapping", "StatusMapping", "DefaultConfidence", "IsEnabled", "Notes"
)
SELECT
  'Kapitalna ulaganja 2024.',
  'arcgis',
  'https://services8.arcgis.com/Usi0jGQwMmBUpFjr/arcgis/rest/services/KapitalnaUlaganja2024_novo/FeatureServer/0/query',
  '{"where":"1=1","outFields":"*","returnGeometry":true,"f":"json","outSR":4326}'::jsonb,
  '{"ExternalId":"OBJECTID","Title":"naziv","LocationText":"Adresa","Description":"Opis_radova","RawCategory":"Vrsta_objekta","EstimatedValueEur":"plan24"}'::jsonb,
  '{"PREDŠKOLSKE USTANOVE":"planned-education","ŠKOLSKI OBJEKTI":"planned-education","ZDRAVSTVENI OBJEKTI":"planned-health","SPORTSKI OBJEKTI":"planned-sport","USTANOVE KULTURE":"planned-culture","OBJEKTI SOCIJALNE SKRBI":"planned-social","*":"planned-other"}'::jsonb,
  '{"*":"unknown"}'::jsonb,
  'medium',
  true,
  'Zagreb seed — gradski kapitalni projekt 2024. (društveni objekti).'
WHERE NOT EXISTS (SELECT 1 FROM public."PlannedProjectSources" WHERE "Name" = 'Kapitalna ulaganja 2024.');

-- ── 2. Kapitalna ulaganja 2023. ──────────────────────────────────────────────
-- Same structure; the amount field is named differently, which is exactly why
-- FieldMapping is per source. Provjereno na živom servisu 10. 8. 2026.:
-- 2024. koristi `plan24`, a 2023. `Plan2023` (veliko P, puna godina).
INSERT INTO public."PlannedProjectSources" (
  "Name", "SourceType", "Url", "QueryParams", "FieldMapping",
  "CategoryMapping", "StatusMapping", "DefaultConfidence", "IsEnabled", "Notes"
)
SELECT
  'Kapitalna ulaganja 2023.',
  'arcgis',
  'https://services8.arcgis.com/Usi0jGQwMmBUpFjr/arcgis/rest/services/KapitalnaUlaganja2023/FeatureServer/0/query',
  '{"where":"1=1","outFields":"*","returnGeometry":true,"f":"json","outSR":4326}'::jsonb,
  '{"ExternalId":"OBJECTID","Title":"naziv","LocationText":"Adresa","Description":"Opis_radova","RawCategory":"Vrsta_objekta","EstimatedValueEur":"Plan2023"}'::jsonb,
  '{"PREDŠKOLSKE USTANOVE":"planned-education","ŠKOLSKI OBJEKTI":"planned-education","ZDRAVSTVENI OBJEKTI":"planned-health","SPORTSKI OBJEKTI":"planned-sport","USTANOVE KULTURE":"planned-culture","OBJEKTI SOCIJALNE SKRBI":"planned-social","*":"planned-other"}'::jsonb,
  '{"*":"unknown"}'::jsonb,
  'medium',
  true,
  'Zagreb seed — gradski kapitalni projekt 2023.'
WHERE NOT EXISTS (SELECT 1 FROM public."PlannedProjectSources" WHERE "Name" = 'Kapitalna ulaganja 2023.');

-- ── 3. Javni arhitektonsko-urbanistički natječaji ────────────────────────────
-- 2003–2025. Suženo na NEIZGRAĐENO od 2015., što je definicija „planirano, još
-- nije izvedeno". Upit provjeren 10. 8. 2026. — vraća 64 zapisa.
--
-- Ključevi u CategoryMapping su STVARNE kodirane vrijednosti s servisa
-- (`GOSPODARSKA NAMJENA`, ne `GOSPODARSKA`). Skraćeni ključ se ne podudara i
-- tiho pada u `planned-other` — čime industrijska zona izgubi svoj minus.
--
-- `INFRASTRUKTURA` namjerno ide u `planned-other`, ne u `planned-major-road`:
-- natječaj za infrastrukturu može biti most, šetnica ili komunalni objekt.
-- Tiho dodijeliti NEGATIVNU kategoriju značilo bi tvrditi nešto što ne znamo.
-- Operater to razvrsta pri potvrdi.
INSERT INTO public."PlannedProjectSources" (
  "Name", "SourceType", "Url", "QueryParams", "FieldMapping",
  "CategoryMapping", "StatusMapping", "DefaultConfidence", "IsEnabled", "Notes"
)
SELECT
  'Javni natječaji',
  'arcgis',
  'https://services8.arcgis.com/Usi0jGQwMmBUpFjr/arcgis/rest/services/javni_natjecaj/FeatureServer/0/query',
  '{"where":"STATUS_ = ''NEIZGRAĐENO'' AND CAST(GODINA_ AS INTEGER) >= 2015","outFields":"*","returnGeometry":true,"f":"json","outSR":4326}'::jsonb,
  '{"ExternalId":"OBJECTID","Title":"PUNI_NAZIV","LocationText":"KR_NAZ_LOK","RawCategory":"NAMJENA_OB","RawStatus":"STATUS_"}'::jsonb,
  '{"DRUŠTVENA INFRASTRUKTURA":"planned-other","INFRASTRUKTURA":"planned-other","ZELENA INFRASTRUKTURA":"planned-green","SPORT I REKREACIJA":"planned-sport","GOSPODARSKA NAMJENA":"planned-industry","STAMBENA NAMJENA":"planned-other","STAMBENO POSLOVNA NAMJENA":"planned-other","MJEŠOVITA NAMJENA":"planned-other","MJEŠOVITA NAMJENA, JAVNI PARK":"planned-green","GROBLJA":"planned-other","*":"planned-other"}'::jsonb,
  '{"NEIZGRAĐENO":"u planu","IZGRAĐENO":"gotovo","NEPOZNATO":"unknown","*":"unknown"}'::jsonb,
  'medium',
  true,
  'Zagreb seed — javni natječaji (NEIZGRAĐENO od 2015.).'
WHERE NOT EXISTS (SELECT 1 FROM public."PlannedProjectSources" WHERE "Name" = 'Javni natječaji');

-- Self-check: exactly the three seed rows, all enabled.
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."PlannedProjectSources"
     WHERE "IsEnabled" = true
     AND "Name" IN ('Kapitalna ulaganja 2024.','Kapitalna ulaganja 2023.','Javni natječaji')
     HAVING COUNT(*) = 3
  ) THEN
    RAISE EXCEPTION 'Seed incomplete: expected 3 enabled Zagreb sources (database=%)', current_database();
  END IF;
  RAISE NOTICE 'OK — 3 enabled planned-project sources seeded in database "%".', current_database();
END
$verify$;

COMMIT;
