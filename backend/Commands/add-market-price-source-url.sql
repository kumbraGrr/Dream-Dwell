-- Migration: add Source and SourceUrl columns to MarketPrices
-- Run once against the DreamDwell database

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'MarketPrices' AND column_name = 'Source'
    ) THEN
        ALTER TABLE "MarketPrices"
            ADD COLUMN "Source" VARCHAR(50);
        RAISE NOTICE 'Added Source column';
    ELSE
        RAISE NOTICE 'Source column already exists';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'MarketPrices' AND column_name = 'SourceUrl'
    ) THEN
        ALTER TABLE "MarketPrices"
            ADD COLUMN "SourceUrl" TEXT;
        RAISE NOTICE 'Added SourceUrl column';
    ELSE
        RAISE NOTICE 'SourceUrl column already exists';
    END IF;
END
$$;

-- Index on Source for filtering by portal
CREATE INDEX IF NOT EXISTS "IX_MarketPrices_Source" ON "MarketPrices" ("Source");

SELECT 'MarketPrices Source/SourceUrl migration complete' AS status;
