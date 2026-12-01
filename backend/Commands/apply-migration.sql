-- Migration: Add Description and Name fields to Icons and Categories
-- This script adds the missing columns to match the updated models

-- Add Description column to Categories table
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "Description" text;

-- Add Name column to Icons table (with default value for existing records)
ALTER TABLE "Icons" ADD COLUMN IF NOT EXISTS "Name" text NOT NULL DEFAULT 'Icon';

-- Add Description column to Icons table
ALTER TABLE "Icons" ADD COLUMN IF NOT EXISTS "Description" text;

-- Rename Base64 column to Image in Icons table
ALTER TABLE "Icons" RENAME COLUMN "Base64" TO "Image";

-- Update existing Icons records to have proper names
UPDATE "Icons" SET "Name" = 'Icon ' || "Id"::text WHERE "Name" = 'Icon';

-- Remove the default value constraint from Name column
ALTER TABLE "Icons" ALTER COLUMN "Name" DROP DEFAULT;

-- Verify the changes
SELECT 
    'Categories' as table_name,
    column_name,
    data_type,
    is_nullable
FROM information_schema.columns 
WHERE table_name = 'Categories' AND table_schema = 'public'
UNION ALL
SELECT 
    'Icons' as table_name,
    column_name,
    data_type,
    is_nullable
FROM information_schema.columns 
WHERE table_name = 'Icons' AND table_schema = 'public'
ORDER BY table_name, column_name;
