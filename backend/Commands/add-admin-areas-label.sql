-- Opcionalno: ljudski nazivi zona za UI (GET /api/config/client-scoring nadopunjava zoneLabels).
ALTER TABLE "Admin_areas" ADD COLUMN IF NOT EXISTS label TEXT;
