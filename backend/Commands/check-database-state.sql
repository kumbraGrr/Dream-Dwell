-- Check current database state for Configuration table
-- This script helps diagnose the category/icon issue

-- Check Configuration table structure
SELECT 
    column_name, 
    data_type, 
    is_nullable, 
    column_default
FROM information_schema.columns 
WHERE table_name = 'Configuration' 
AND table_schema = 'public'
ORDER BY ordinal_position;

-- Check if Categories table exists and has data
SELECT 'Categories table check' as check_type;
SELECT COUNT(*) as category_count FROM "Categories";

-- Check if Icons table
SELECT 'Icons table check' as check_type;
SELECT COUNT(*) as icon_count FROM "Icons";

-- Check Configuration table data
SELECT 'Configuration data check' as check_type;
SELECT 
    Id,
    "TableName",
    "CategoryId",
    "IconId",
    CASE 
        WHEN "CategoryId" IS NULL THEN 'NULL'
        WHEN "CategoryId" = 0 THEN 'ZERO (invalid)'
        ELSE 'Valid ID: ' || "CategoryId"::text
    END as category_status,
    CASE 
        WHEN "IconId" IS NULL THEN 'NULL'
        WHEN "IconId" = 0 THEN 'ZERO (invalid)'
        ELSE 'Valid ID: ' || "IconId"::text
    END as icon_status
FROM "Configuration"
LIMIT 10;

-- Check foreign key constraints
SELECT 
    tc.constraint_name,
    tc.table_name,
    kcu.column_name,
    ccu.table_name AS foreign_table_name,
    ccu.column_name AS foreign_column_name
FROM information_schema.table_constraints AS tc
JOIN information_schema.key_column_usage AS kcu
    ON tc.constraint_name = kcu.constraint_name
    AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage AS ccu
    ON ccu.constraint_name = tc.constraint_name
    AND ccu.table_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
    AND tc.table_name = 'Configuration';
