-- Add validated and isValid columns to POI tables
-- This script can be run directly in PostgreSQL

-- Add columns to POI_point table
ALTER TABLE public."POI_point" ADD COLUMN IF NOT EXISTS validated boolean DEFAULT false;
ALTER TABLE public."POI_point" ADD COLUMN IF NOT EXISTS isValid boolean DEFAULT NULL;

-- Add columns to POI_polygon table (if it exists)
DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'POI_polygon') THEN
        ALTER TABLE public."POI_polygon" ADD COLUMN IF NOT EXISTS validated boolean DEFAULT false;
        ALTER TABLE public."POI_polygon" ADD COLUMN IF NOT EXISTS isValid boolean DEFAULT NULL;
    END IF;
END $$;
