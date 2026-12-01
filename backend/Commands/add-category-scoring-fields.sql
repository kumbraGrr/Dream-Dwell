-- Migration: Add scoring fields to Categories table
-- This script adds default_weight, count_weight, distance_weight, and is_negative columns

-- Add scoring weight columns to Categories table
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "DefaultWeight" double precision NOT NULL DEFAULT 0.0;
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "CountWeight" double precision NOT NULL DEFAULT 0.0;
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "DistanceWeight" double precision NOT NULL DEFAULT 0.0;
ALTER TABLE "Categories" ADD COLUMN IF NOT EXISTS "IsNegative" boolean NOT NULL DEFAULT false;

-- Verify the changes
SELECT 
    'Categories' as table_name,
    column_name,
    data_type,
    is_nullable,
    column_default
FROM information_schema.columns 
WHERE table_name = 'Categories' AND table_schema = 'public'
    AND column_name IN ('DefaultWeight', 'CountWeight', 'DistanceWeight', 'IsNegative')
ORDER BY column_name;

