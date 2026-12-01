using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddCategoryScoringV2Fields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<double>(
                name: "CountSaturationK",
                table: "Categories",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "DistanceDecayFactorKm",
                table: "Categories",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "TotalScoreWeight",
                table: "Categories",
                type: "double precision",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CountSaturationK",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "DistanceDecayFactorKm",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "TotalScoreWeight",
                table: "Categories");
        }
    }
}
