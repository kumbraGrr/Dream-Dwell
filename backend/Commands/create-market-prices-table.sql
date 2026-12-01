-- Migration: Create market_prices table for tracking real estate listing prices
-- Minimal fields - CityDistrict/Settlement are derived from Lat/Lon via reverse geocoding
-- PricePerM2 is auto-calculated from PriceEur / AreaM2 via trigger

CREATE TABLE IF NOT EXISTS "MarketPrices" (
    "Id"              SERIAL PRIMARY KEY,

    "PropertyType"    VARCHAR(50)     NOT NULL DEFAULT 'stan',  -- 'stan', 'kuca', 'zemljiste', 'poslovni_prostor'
    "PriceEur"        DECIMAL(12,2)   NOT NULL,                 -- Cijena u EUR
    "AreaM2"          DECIMAL(10,2),                            -- Površina u m²
    "PricePerM2"      DECIMAL(12,2)                             -- Auto: PriceEur / AreaM2
                      GENERATED ALWAYS AS (
                          CASE WHEN "AreaM2" IS NOT NULL AND "AreaM2" > 0
                               THEN ROUND("PriceEur" / "AreaM2", 2)
                               ELSE NULL
                          END
                      ) STORED,
    "Rooms"           DECIMAL(3,1),                             -- Broj soba (npr. 2.0, 3.5)
    "Floor"           INTEGER,                                  -- Kat
    "IsNewBuild"      BOOLEAN         NOT NULL DEFAULT false,   -- true = novogradnja, false = starogradnja

    "ListingDate"     DATE,                                     -- Datum objave oglasa

    "Latitude"        DOUBLE PRECISION NOT NULL,
    "Longitude"       DOUBLE PRECISION NOT NULL,

    "CreatedAt"       TIMESTAMP       NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "IX_MarketPrices_PropertyType" ON "MarketPrices" ("PropertyType");
CREATE INDEX IF NOT EXISTS "IX_MarketPrices_ListingDate" ON "MarketPrices" ("ListingDate" DESC);
CREATE INDEX IF NOT EXISTS "IX_MarketPrices_Coords" ON "MarketPrices" ("Latitude", "Longitude");

SELECT 'MarketPrices table created successfully' AS status;

-- ── Migration for existing tables: add AreaM2 + PricePerM2 ─────────────────
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'MarketPrices' AND column_name = 'AreaM2'
    ) THEN
        ALTER TABLE "MarketPrices"
            ADD COLUMN "AreaM2" DECIMAL(10,2);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'MarketPrices' AND column_name = 'PricePerM2'
    ) THEN
        ALTER TABLE "MarketPrices"
            ADD COLUMN "PricePerM2" DECIMAL(12,2)
            GENERATED ALWAYS AS (
                CASE WHEN "AreaM2" IS NOT NULL AND "AreaM2" > 0
                     THEN ROUND("PriceEur" / "AreaM2", 2)
                     ELSE NULL
                END
            ) STORED;
    END IF;
END
$$;
