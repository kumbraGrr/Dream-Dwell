using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddSectionAndInfoOnlyFields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Section grouping label on Categories (nullable free-text).
            migrationBuilder.AddColumn<string>(
                name: "Section",
                table: "Categories",
                type: "text",
                nullable: true);

            // Information-only flag on Configuration. Default false: existing rows continue to score normally.
            migrationBuilder.AddColumn<bool>(
                name: "IsInformationOnly",
                table: "Configuration",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IsInformationOnly",
                table: "Configuration");

            migrationBuilder.DropColumn(
                name: "Section",
                table: "Categories");
        }
    }
}
