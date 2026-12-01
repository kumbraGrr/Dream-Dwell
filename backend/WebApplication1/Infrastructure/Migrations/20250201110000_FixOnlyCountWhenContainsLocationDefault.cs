using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class FixOnlyCountWhenContainsLocationDefault : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Backfill NULLs so no row has null (treat as false)
            migrationBuilder.Sql(@"
                UPDATE ""Configuration""
                SET ""OnlyCountWhenContainsLocation"" = false
                WHERE ""OnlyCountWhenContainsLocation"" IS NULL;
            ");
            // Ensure default for new rows
            migrationBuilder.Sql(@"
                ALTER TABLE ""Configuration""
                ALTER COLUMN ""OnlyCountWhenContainsLocation"" SET DEFAULT false;
            ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Remove default only; do not re-introduce NULLs
            migrationBuilder.Sql(@"
                ALTER TABLE ""Configuration""
                ALTER COLUMN ""OnlyCountWhenContainsLocation"" DROP DEFAULT;
            ");
        }
    }
}
