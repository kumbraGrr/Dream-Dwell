-- Migration to add Color column to Configuration table
-- Run this SQL script to add the Color column for polygon configurations

ALTER TABLE "Configuration"
ADD COLUMN IF NOT EXISTS "Color" character varying(7);

-- Add comment to explain the column
COMMENT ON COLUMN "Configuration"."Color" IS 'Hex color code for polygon configurations (e.g., #FF5733). Only used when GeomType is Polygon.';

