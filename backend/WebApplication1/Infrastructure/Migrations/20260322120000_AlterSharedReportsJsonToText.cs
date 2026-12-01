using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations;

/// <summary>
/// If SharedReports was created with jsonb columns, convert to text for reliable EF string mapping.
/// No-op when columns are already text (e.g. fresh install after migration file was updated).
/// </summary>
public partial class AlterSharedReportsJsonToText : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql(@"
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'SharedReports' AND column_name = 'ScoreDataJson' AND udt_name = 'jsonb'
  ) THEN
    ALTER TABLE ""SharedReports"" ALTER COLUMN ""ScoreDataJson"" TYPE text USING ""ScoreDataJson""::text;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'SharedReports' AND column_name = 'PriceStatsJson' AND udt_name = 'jsonb'
  ) THEN
    ALTER TABLE ""SharedReports"" ALTER COLUMN ""PriceStatsJson"" TYPE text USING ""PriceStatsJson""::text;
  END IF;
END $$;
");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql(@"
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'SharedReports' AND column_name = 'ScoreDataJson' AND udt_name = 'text'
  ) THEN
    ALTER TABLE ""SharedReports"" ALTER COLUMN ""ScoreDataJson"" TYPE jsonb USING ""ScoreDataJson""::jsonb;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'SharedReports' AND column_name = 'PriceStatsJson' AND udt_name = 'text'
  ) THEN
    ALTER TABLE ""SharedReports"" ALTER COLUMN ""PriceStatsJson"" TYPE jsonb USING ""PriceStatsJson""::jsonb;
  END IF;
END $$;
");
    }
}
