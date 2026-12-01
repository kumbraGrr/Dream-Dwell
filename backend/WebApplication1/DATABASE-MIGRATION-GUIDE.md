# Database Migration Guide

This guide explains how to apply the database migration to add the missing columns for the Manager system.

## 🚨 **Problem**

The database schema is missing the following columns:
- **Categories table**: Missing `Description` column
- **Icons table**: Missing `Name` and `Description` columns, and has `Base64` instead of `Image`

## 🔧 **Solution**

We need to apply a database migration to add these columns.

## 📋 **Migration Steps**

### Option 1: Using SQL Script (Recommended)

1. **Open your PostgreSQL client** (pgAdmin, DBeaver, or psql command line)

2. **Connect to your database** using your connection details

3. **Run the SQL script**:
   ```sql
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
   ```

### Option 2: Using PowerShell Script

1. **Open PowerShell** in the backend directory
2. **Run the script**:
   ```powershell
   .\apply-migration.ps1 -ConnectionString "Host=localhost;Database=dreamdwell;Username=postgres;Password=your_password"
   ```

### Option 3: Using psql Command Line

1. **Open command prompt/terminal**
2. **Navigate to the backend directory**
3. **Run the command**:
   ```bash
   psql -d "Host=localhost;Database=dreamdwell;Username=postgres;Password=your_password" -f apply-migration.sql
   ```

## ✅ **Verification**

After applying the migration, verify the changes by running this query:

```sql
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
```

**Expected Result:**
- **Categories**: `Id`, `Name`, `Description`
- **Icons**: `Id`, `Name`, `Image`, `Description`

## 🧪 **Testing**

After applying the migration:

1. **Start the backend server**:
   ```bash
   cd backend/WebApplication1
   dotnet run
   ```

2. **Test the API endpoints**:
   - `GET https://localhost:7008/api/category`
   - `GET https://localhost:7008/api/icon`

3. **Test the frontend**:
   - Navigate to `/manager` in your application
   - Test the Categories and Icons tabs

## 🐛 **Troubleshooting**

### Common Issues:

1. **Permission Denied**
   - Make sure you have the correct database permissions
   - Check your connection string

2. **Column Already Exists**
   - The `IF NOT EXISTS` clause should handle this
   - If you get errors, check if columns already exist

3. **Foreign Key Constraints**
   - The migration should not affect foreign keys
   - If you get constraint errors, check your data

### Rollback (if needed):

```sql
-- Remove the new columns (if you need to rollback)
ALTER TABLE "Categories" DROP COLUMN IF EXISTS "Description";
ALTER TABLE "Icons" DROP COLUMN IF EXISTS "Name";
ALTER TABLE "Icons" DROP COLUMN IF EXISTS "Description";
ALTER TABLE "Icons" RENAME COLUMN "Image" TO "Base64";
```

## 📝 **What This Migration Does**

1. **Adds `Description` column** to Categories table (nullable)
2. **Adds `Name` column** to Icons table (required, with default for existing records)
3. **Adds `Description` column** to Icons table (nullable)
4. **Renames `Base64` to `Image`** in Icons table
5. **Updates existing records** to have proper names
6. **Removes default constraint** from Name column

## 🎯 **After Migration**

Once the migration is applied:

1. **The Manager system will work** with full CRUD operations
2. **Categories can have descriptions** for better organization
3. **Icons can have names and descriptions** for better management
4. **The API endpoints will function** correctly
5. **The frontend will display** all data properly

## 🚀 **Next Steps**

After applying the migration:

1. **Test the Manager interface** at `/manager`
2. **Create some test categories and icons**
3. **Test the enhanced configuration manager**
4. **Verify all CRUD operations work**

The Manager system will be fully functional! 🎉
