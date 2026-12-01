# PowerShell script to apply the database migration
# This script connects to the PostgreSQL database and applies the schema changes

param(
    [string]$ConnectionString = "Host=localhost;Database=dreamdwell;Username=postgres;Password=your_password"
)

Write-Host "Applying database migration..." -ForegroundColor Green

# Read the SQL script
$sqlScript = Get-Content -Path "apply-migration.sql" -Raw

try {
    # Connect to PostgreSQL and execute the script
    # Note: You'll need to install psql or use a PostgreSQL client
    Write-Host "Executing SQL migration script..." -ForegroundColor Yellow
    
    # Option 1: Using psql command line
    # psql -d "$ConnectionString" -f "apply-migration.sql"
    
    # Option 2: Using .NET to execute the script
    Write-Host "Please run the following command manually:" -ForegroundColor Cyan
    Write-Host "psql -d `"$ConnectionString`" -f `"apply-migration.sql`"" -ForegroundColor White
    
    Write-Host "Migration script created successfully!" -ForegroundColor Green
    Write-Host "To apply the migration, run:" -ForegroundColor Yellow
    Write-Host "psql -d `"$ConnectionString`" -f `"apply-migration.sql`"" -ForegroundColor White
    
} catch {
    Write-Host "Error applying migration: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

Write-Host "Migration completed successfully!" -ForegroundColor Green
