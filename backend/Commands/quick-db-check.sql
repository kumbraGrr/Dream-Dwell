-- Quick database check to see if categories and icons exist
SELECT 'Categories check' as check_type, COUNT(*) as count FROM "Categories";
SELECT 'Icons check' as check_type, COUNT(*) as count FROM "Icons";
SELECT 'Configuration check' as check_type, COUNT(*) as count FROM "Configuration";

-- Check if Configuration table has CategoryId and IconId values
SELECT 
    'Configuration data' as check_type,
    COUNT(*) as total_records,
    COUNT("CategoryId") as records_with_category_id,
    COUNT("IconId") as records_with_icon_id,
    COUNT(CASE WHEN "CategoryId" IS NOT NULL AND "CategoryId" > 0 THEN 1 END) as valid_category_ids,
    COUNT(CASE WHEN "IconId" IS NOT NULL AND "IconId" > 0 THEN 1 END) as valid_icon_ids
FROM "Configuration";

-- Show sample categories
SELECT 'Sample categories' as check_type, "Id", "Name" FROM "Categories" LIMIT 5;

-- Show sample icons  
SELECT 'Sample icons' as check_type, "Id", LENGTH("Image") as image_length FROM "Icons" LIMIT 5;
