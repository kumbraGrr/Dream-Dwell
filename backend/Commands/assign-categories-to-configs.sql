-- Assign categories to existing configurations
-- This script assigns categories to configurations that don't have them

-- First, let's see what we have
SELECT 'Before assignment' as status, 
       COUNT(*) as total_configs,
       COUNT("CategoryId") as configs_with_category,
       COUNT(CASE WHEN "CategoryId" IS NOT NULL AND "CategoryId" > 0 THEN 1 END) as valid_categories
FROM "Configuration";

-- Assign categories based on table name patterns
UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    WHERE "Name" = 'Cultural and Historical Sites' 
    LIMIT 1
)
WHERE "TableName" ILIKE '%museum%' 
   OR "TableName" ILIKE '%monument%' 
   OR "TableName" ILIKE '%historical%'
   AND ("CategoryId" IS NULL OR "CategoryId" = 0);

UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    WHERE "Name" = 'Health & Medical' 
    LIMIT 1
)
WHERE "TableName" ILIKE '%hospital%' 
   OR "TableName" ILIKE '%clinic%' 
   OR "TableName" ILIKE '%medical%'
   AND ("CategoryId" IS NULL OR "CategoryId" = 0);

UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    WHERE "Name" = 'Educational Institutions' 
    LIMIT 1
)
WHERE "TableName" ILIKE '%school%' 
   OR "TableName" ILIKE '%university%' 
   OR "TableName" ILIKE '%education%'
   AND ("CategoryId" IS NULL OR "CategoryId" = 0);

UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    WHERE "Name" = 'Restaurants and Cafes' 
    LIMIT 1
)
WHERE "TableName" ILIKE '%restaurant%' 
   OR "TableName" ILIKE '%cafe%' 
   OR "TableName" ILIKE '%food%'
   AND ("CategoryId" IS NULL OR "CategoryId" = 0);

UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    WHERE "Name" = 'Shops and Commercial Buildings' 
    LIMIT 1
)
WHERE "TableName" ILIKE '%shop%' 
   OR "TableName" ILIKE '%store%' 
   OR "TableName" ILIKE '%commercial%'
   AND ("CategoryId" IS NULL OR "CategoryId" = 0);

-- Assign a default category to any remaining configurations
UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    WHERE "Name" = 'Public Services' 
    LIMIT 1
)
WHERE "CategoryId" IS NULL OR "CategoryId" = 0;

-- Assign icons to configurations
UPDATE "Configuration" 
SET "IconId" = (
    SELECT "Id" FROM "Icons" 
    ORDER BY "Id" 
    LIMIT 1
)
WHERE "IconId" IS NULL OR "IconId" = 0;

-- Check results
SELECT 'After assignment' as status, 
       COUNT(*) as total_configs,
       COUNT("CategoryId") as configs_with_category,
       COUNT(CASE WHEN "CategoryId" IS NOT NULL AND "CategoryId" > 0 THEN 1 END) as valid_categories,
       COUNT(CASE WHEN "IconId" IS NOT NULL AND "IconId" > 0 THEN 1 END) as valid_icons
FROM "Configuration";

-- Show sample results
SELECT 'Sample results' as status, 
       "Id", 
       "TableName", 
       "CategoryId", 
       "IconId",
       (SELECT "Name" FROM "Categories" WHERE "Id" = "Configuration"."CategoryId") as category_name
FROM "Configuration" 
LIMIT 10;
