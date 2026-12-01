-- Per-category scoring tuning (ScoreController):
-- TopNPois: koliko najbližih POI-ja uzeti u obzir (npr. bolnice 2–3, kafići 10)
-- ReferenceAccessibilityA: strmost krivulje kvalitete u odnosu na indeks pristupačnosti

ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "TopNPois" integer;
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "ReferenceAccessibilityA" double precision;
