-- Assign default category to all configurations that don't have a category
-- This is a simple fix to get categories working

-- First, check current state
SELECT 'Before assignment' as status, 
       COUNT(*) as total_configs,
       COUNT(CASE WHEN "CategoryId" IS NULL OR "CategoryId" = 0 THEN 1 END) as configs_without_category,
       COUNT(CASE WHEN "CategoryId" > 0 THEN 1 END) as configs_with_category
FROM "Configuration";

-- Get the first available category ID
-- Assign it to all configurations that don't have a category
UPDATE "Configuration" 
SET "CategoryId" = (
    SELECT "Id" FROM "Categories" 
    ORDER BY "Id" 
    LIMIT 1
)
WHERE "CategoryId" IS NULL OR "CategoryId" = 0;

-- Get the first available icon ID  
-- Assign it to all configurations that don't have an icon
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
       COUNT(CASE WHEN "CategoryId" IS NULL OR "CategoryId" = 0 THEN 1 END) as configs_without_category,
       COUNT(CASE WHEN "CategoryId" > 0 THEN 1 END) as configs_with_category,
       COUNT(CASE WHEN "IconId" > 0 THEN 1 END) as configs_with_icon
FROM "Configuration";

-- Show sample results
SELECT 'Sample results' as status, 
       c."Id" as config_id,
       c."TableName", 
       c."CategoryId", 
       c."IconId",
       cat."Name" as category_name
FROM "Configuration" c
LEFT JOIN "Categories" cat ON c."CategoryId" = cat."Id"
LIMIT 10;
