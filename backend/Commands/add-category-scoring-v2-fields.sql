-- Scoring improvements: per-category decay, count saturation, total weight
-- DistanceDecayFactorKm: koliko brzo doprinos pada s udaljenošću (km)
--   škole/obrazovanje: 1.5, dućani/trgovine: 0.8, parkovi: 1.5, transport: 0.5
-- CountSaturationK: za formulu 1-exp(-k*count), default 0.1
-- TotalScoreWeight: težina u ponderiranom prosjeku ukupne ocjene (default = DefaultWeight)

ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "DistanceDecayFactorKm" double precision;
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "CountSaturationK" double precision;
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "TotalScoreWeight" double precision;

-- Optional: set defaults for known category types by name (run manually if needed)
-- UPDATE "Categories" SET "DistanceDecayFactorKm" = 0.5 WHERE "Name" ILIKE '%transport%' OR "Name" ILIKE '%prijevoz%';
-- UPDATE "Categories" SET "DistanceDecayFactorKm" = 0.8 WHERE "Name" ILIKE '%trgov%' OR "Name" ILIKE '%shop%';
-- UPDATE "Categories" SET "DistanceDecayFactorKm" = 1.5 WHERE "Name" ILIKE '%škola%' OR "Name" ILIKE '%obrazovanje%' OR "Name" ILIKE '%park%';
