using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddMarketPriceTable : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Configuration_Categories_CategoryId",
                table: "Configuration");

            migrationBuilder.DropForeignKey(
                name: "FK_Configuration_Icons_IconId",
                table: "Configuration");

            migrationBuilder.RenameColumn(
                name: "Description",
                table: "Categories",
                newName: "NoteWhenNotContainsLocation");

            migrationBuilder.AlterColumn<string>(
                name: "TypeColumn",
                table: "Configuration",
                type: "text",
                nullable: true,
                oldClrType: typeof(string),
                oldType: "text");

            migrationBuilder.AlterColumn<int>(
                name: "IconId",
                table: "Configuration",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer");

            migrationBuilder.AlterColumn<int>(
                name: "CategoryId",
                table: "Configuration",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer");

            migrationBuilder.AddColumn<string>(
                name: "Color",
                table: "Configuration",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "CountWeight",
                table: "Categories",
                type: "double precision",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<double>(
                name: "DefaultWeight",
                table: "Categories",
                type: "double precision",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<double>(
                name: "DistanceWeight",
                table: "Categories",
                type: "double precision",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<bool>(
                name: "IsNegative",
                table: "Categories",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<double>(
                name: "MaxExpectedArea",
                table: "Categories",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "NoPresentWeight",
                table: "Categories",
                type: "double precision",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<string>(
                name: "NoteWhenContainsLocation",
                table: "Categories",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "OnlyCountWhenContainsLocation",
                table: "Categories",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "UseAreaScoring",
                table: "Categories",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "MarketPrices",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    PropertyType = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false, defaultValue: "stan"),
                    PriceEur = table.Column<decimal>(type: "numeric(12,2)", nullable: false),
                    Rooms = table.Column<decimal>(type: "numeric(3,1)", nullable: true),
                    Floor = table.Column<int>(type: "integer", nullable: true),
                    IsNewBuild = table.Column<bool>(type: "boolean", nullable: false),
                    ListingDate = table.Column<DateOnly>(type: "date", nullable: true),
                    Latitude = table.Column<double>(type: "double precision", nullable: false),
                    Longitude = table.Column<double>(type: "double precision", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MarketPrices", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_MarketPrices_Latitude_Longitude",
                table: "MarketPrices",
                columns: new[] { "Latitude", "Longitude" });

            migrationBuilder.CreateIndex(
                name: "IX_MarketPrices_ListingDate",
                table: "MarketPrices",
                column: "ListingDate");

            migrationBuilder.CreateIndex(
                name: "IX_MarketPrices_PropertyType",
                table: "MarketPrices",
                column: "PropertyType");

            migrationBuilder.AddForeignKey(
                name: "FK_Configuration_Categories_CategoryId",
                table: "Configuration",
                column: "CategoryId",
                principalTable: "Categories",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);

            migrationBuilder.AddForeignKey(
                name: "FK_Configuration_Icons_IconId",
                table: "Configuration",
                column: "IconId",
                principalTable: "Icons",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Configuration_Categories_CategoryId",
                table: "Configuration");

            migrationBuilder.DropForeignKey(
                name: "FK_Configuration_Icons_IconId",
                table: "Configuration");

            migrationBuilder.DropTable(
                name: "MarketPrices");

            migrationBuilder.DropColumn(
                name: "Color",
                table: "Configuration");

            migrationBuilder.DropColumn(
                name: "CountWeight",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "DefaultWeight",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "DistanceWeight",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "IsNegative",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "MaxExpectedArea",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "NoPresentWeight",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "NoteWhenContainsLocation",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "OnlyCountWhenContainsLocation",
                table: "Categories");

            migrationBuilder.DropColumn(
                name: "UseAreaScoring",
                table: "Categories");

            migrationBuilder.RenameColumn(
                name: "NoteWhenNotContainsLocation",
                table: "Categories",
                newName: "Description");

            migrationBuilder.AlterColumn<string>(
                name: "TypeColumn",
                table: "Configuration",
                type: "text",
                nullable: false,
                defaultValue: "",
                oldClrType: typeof(string),
                oldType: "text",
                oldNullable: true);

            migrationBuilder.AlterColumn<int>(
                name: "IconId",
                table: "Configuration",
                type: "integer",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);

            migrationBuilder.AlterColumn<int>(
                name: "CategoryId",
                table: "Configuration",
                type: "integer",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);

            migrationBuilder.AddForeignKey(
                name: "FK_Configuration_Categories_CategoryId",
                table: "Configuration",
                column: "CategoryId",
                principalTable: "Categories",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);

            migrationBuilder.AddForeignKey(
                name: "FK_Configuration_Icons_IconId",
                table: "Configuration",
                column: "IconId",
                principalTable: "Icons",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);
        }
    }
}
