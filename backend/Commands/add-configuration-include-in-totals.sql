-- Add flag: include layer in aggregate "nearby totals" counts (default true).
-- When false, UI should omit counts from sums but still use map polygons/points and coveragePercent.
ALTER TABLE "Configuration"
ADD COLUMN IF NOT EXISTS "IncludeInTotals" boolean NOT NULL DEFAULT true;
