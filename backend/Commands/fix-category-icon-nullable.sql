-- Fix CategoryId and IconId to be nullable in Configuration table
-- This script fixes the database schema mismatch

-- First, drop the foreign key constraints
ALTER TABLE "Configuration" DROP CONSTRAINT IF EXISTS "FK_Configuration_Categories_CategoryId";
ALTER TABLE "Configuration" DROP CONSTRAINT IF EXISTS "FK_Configuration_Icons_IconId";

-- Drop the unique index on CategoryId (it should not be unique)
DROP INDEX IF EXISTS "IX_Configuration_CategoryId";

-- Make CategoryId and IconId nullable
ALTER TABLE "Configuration" ALTER COLUMN "CategoryId" DROP NOT NULL;
ALTER TABLE "Configuration" ALTER COLUMN "IconId" DROP NOT NULL;

-- Set NULL values for records with 0 values (which are invalid)
UPDATE "Configuration" SET "CategoryId" = NULL WHERE "CategoryId" = 0;
UPDATE "Configuration" SET "IconId" = NULL WHERE "IconId" = 0;

-- Recreate the foreign key constraints with proper nullable settings
ALTER TABLE "Configuration" 
ADD CONSTRAINT "FK_Configuration_Categories_CategoryId" 
FOREIGN KEY ("CategoryId") REFERENCES "Categories"("Id") 
ON DELETE SET NULL;

ALTER TABLE "Configuration" 
ADD CONSTRAINT "FK_Configuration_Icons_IconId" 
FOREIGN KEY ("IconId") REFERENCES "Icons"("Id") 
ON DELETE SET NULL;

-- Recreate the indexes
CREATE INDEX "IX_Configuration_CategoryId" ON "Configuration"("CategoryId");
CREATE INDEX "IX_Configuration_IconId" ON "Configuration"("IconId");
