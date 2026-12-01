-- Debug category issue - check what's happening with categories
-- This script helps identify why categories aren't showing up

-- 1. Check if categories exist
SELECT 'Categories exist' as check_type, COUNT(*) as count FROM "Categories";

-- 2. Check if icons exist  
SELECT 'Icons exist' as check_type, COUNT(*) as count FROM "Icons";

-- 3. Check Configuration table CategoryId values
SELECT 
    'Configuration CategoryId analysis' as check_type,
    COUNT(*) as total_configs,
    COUNT("CategoryId") as configs_with_category_id,
    COUNT(CASE WHEN "CategoryId" IS NULL THEN 1 END) as null_category_ids,
    COUNT(CASE WHEN "CategoryId" = 0 THEN 1 END) as zero_category_ids,
    COUNT(CASE WHEN "CategoryId" > 0 THEN 1 END) as valid_category_ids
FROM "Configuration";

-- 4. Show sample configurations with their CategoryId
SELECT 
    'Sample configurations' as check_type,
    "Id",
    "TableName", 
    "CategoryId",
    "IconId"
FROM "Configuration" 
LIMIT 10;

-- 5. Check if there are any valid category assignments
SELECT 
    'Valid category assignments' as check_type,
    c."Id" as config_id,
    c."TableName",
    c."CategoryId",
    cat."Name" as category_name
FROM "Configuration" c
LEFT JOIN "Categories" cat ON c."CategoryId" = cat."Id"
WHERE c."CategoryId" IS NOT NULL AND c."CategoryId" > 0
LIMIT 10;

-- 6. Show all available categories
SELECT 'Available categories' as check_type, "Id", "Name" FROM "Categories" ORDER BY "Id";
