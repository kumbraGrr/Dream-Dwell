using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddValidatedFieldToPOITables : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Add validated field to POI_point table
            migrationBuilder.AddColumn<bool>(
                name: "validated",
                table: "POI_point",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            // Add isValid field to POI_point table (nullable)
            migrationBuilder.AddColumn<bool>(
                name: "isValid",
                table: "POI_point",
                type: "boolean",
                nullable: true,
                defaultValue: null);

            // Add validated field to POI_polygon table (if it exists)
            migrationBuilder.Sql(@"
                DO $$
                BEGIN
                    IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'POI_polygon') THEN
                        ALTER TABLE public.""POI_polygon"" ADD COLUMN IF NOT EXISTS validated boolean DEFAULT false;
                        ALTER TABLE public.""POI_polygon"" ADD COLUMN IF NOT EXISTS isValid boolean DEFAULT NULL;
                    END IF;
                END $$;
            ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Remove validated and valid fields from POI_point table
            migrationBuilder.DropColumn(
                name: "validated",
                table: "POI_point");

            migrationBuilder.DropColumn(
                name: "isValid",
                table: "POI_point");

            // Remove validated and valid fields from POI_polygon table (if it exists)
            migrationBuilder.Sql(@"
                DO $$
                BEGIN
                    IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'POI_polygon') THEN
                        ALTER TABLE public.""POI_polygon"" DROP COLUMN IF EXISTS validated;
                        ALTER TABLE public.""POI_polygon"" DROP COLUMN IF EXISTS isValid;
                    END IF;
                END $$;
            ");
        }
    }
}
